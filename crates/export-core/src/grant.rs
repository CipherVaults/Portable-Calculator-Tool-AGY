// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The safe file-grant model.
//!
//! The export core never sees or chooses a file path. Instead:
//!
//! 1. A person picks where to save, in the host's own save dialog. Only then does the host
//!    [`GrantLedger::issue`] a grant: an opaque id bound to one format and a byte budget. An
//!    assistant or automation cannot issue one ([`GrantOrigin::Assistant`] is refused); it can
//!    prepare an export and ask the person to pick a place.
//! 2. [`deliver`] redeems the grant once. Before anything is written it checks that the
//!    artifact, its manifest entry, the manifest text and the manifest digest all agree, and that
//!    the format and size match the grant. Then it hands the artifact and the manifest to the
//!    host's [`ArtifactSink`], which writes them whole or not at all, at the place the person
//!    chose. The manifest is written last, so a manifest on disk means the export succeeded.
//! 3. A grant is single-use. It is consumed even when the write fails, and the ledger refuses to
//!    issue a used or revoked id again for as long as it remembers it (the most recent 4,096),
//!    so a failed or repeated attempt cannot be redirected or replayed; the person picks again.
//!    Hosts should still make ids unique (random or counter-based) rather than rely on that.
//!
//! [`GrantOrigin`] is declared by the host. The host must only pass
//! [`GrantOrigin::PersonInHostDialog`] from its own save-dialog code path; this crate cannot
//! see who clicked.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use crate::error::{ExportError, Limit};
use crate::limits::{MAX_OPEN_GRANTS, MAX_OUTPUT_BYTES, MAX_REMEMBERED_USED_GRANTS};
use crate::manifest::{tagged_sha256_hex, MANIFEST_TAG};
use crate::request::Format;
use crate::{sha256_hex, ExportOutcome};

/// Who asked for the grant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrantOrigin {
    /// A person chose the destination in the host's own dialog.
    PersonInHostDialog,
    /// An assistant, script or remote command. Always refused.
    Assistant,
}

/// An opaque grant id made by the host (`[A-Za-z0-9_-]{16,128}`, from a random source).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct GrantId(String);

impl GrantId {
    /// Validate a host-made id.
    pub fn new(id: &str) -> Result<GrantId, ExportError> {
        let ok = (16..=128).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        if ok {
            Ok(GrantId(id.to_string()))
        } else {
            Err(ExportError::invalid("grantId", "bad_grant_id"))
        }
    }

    /// The id text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Grant {
    format: Format,
    max_bytes: usize,
}

/// What the sink receives with the bytes. Everything here was checked by [`deliver`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delivery {
    pub grant: GrantId,
    pub format: Format,
    pub media_type: &'static str,
    /// Plain SHA-256 of the artifact bytes, as recorded in the manifest.
    pub sha256: String,
    /// Size of the artifact in bytes, as recorded in the manifest.
    pub bytes: usize,
    /// The manifest's content address (`agy.manifest.v1` tagged SHA-256).
    pub manifest_digest: String,
}

/// The host's writer for a granted destination.
pub trait ArtifactSink {
    /// Write `artifact` and then `manifest_json` to the destination behind `delivery.grant`,
    /// each whole. On any failure nothing new may be left behind, and above all no manifest:
    /// a manifest on disk is the sign that the export succeeded. The returned error is shown
    /// by code only, so it must not carry a path.
    fn write_export(
        &mut self,
        delivery: &Delivery,
        artifact: &[u8],
        manifest_json: &[u8],
    ) -> Result<(), SinkError>;
}

/// Defines [`SinkError`], its reason codes and [`SinkError::ALL`] from one list, so a new
/// variant cannot be left out of `ALL` (and so out of the catalog checks).
macro_rules! sink_errors {
    ($($(#[$doc:meta])* $variant:ident => $reason:literal,)*) => {
        /// A sink failure, without detail that could leak a path.
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum SinkError {
            $($(#[$doc])* $variant,)*
        }

        impl SinkError {
            /// Every sink error, for catalogs and tests.
            pub const ALL: &'static [SinkError] = &[$(SinkError::$variant,)*];

            /// Stable reason code, used as the grant error reason.
            pub fn reason(self) -> &'static str {
                match self {
                    $(SinkError::$variant => $reason,)*
                }
            }
        }
    };
}

sink_errors! {
    /// The destination could not be written; nothing was left behind.
    WriteFailed => "write_failed",
    /// The destination disappeared or changed after the person picked it.
    Gone => "destination_gone",
    /// The person cancelled while the file was being written.
    Cancelled => "cancelled",
    /// The disk or quota is full.
    DiskFull => "disk_full",
    /// The system refused access to the destination.
    PermissionDenied => "permission_denied",
    /// The destination, or the folder, is a symbolic link or junction.
    SymlinkRefused => "symlink_refused",
    /// The write would land outside the folder the person granted.
    OutsideGrant => "outside_granted_folder",
    /// A file with that name exists and replacing it was not allowed.
    AlreadyExists => "already_exists",
    /// The file name is not safe on every supported system, or does not match the format.
    BadFileName => "bad_file_name",
    /// The bytes read back from the temporary file did not match the manifest, or the bytes
    /// handed to the sink do not match the delivery.
    VerifyFailed => "verify_failed",
    /// The write failed and putting the folder back the way it was failed too: a new file may
    /// remain, or an old file may still be under its hidden backup name. The person needs to
    /// look in the folder. Never reported when the folder is unchanged.
    CleanupFailed => "cleanup_failed",
}

impl SinkError {
    /// The sink error behind a grant reason code, if it is one.
    pub fn from_reason(reason: &str) -> Option<SinkError> {
        SinkError::ALL
            .iter()
            .copied()
            .find(|e| e.reason() == reason)
    }

    /// Translation key for the message a person sees (`i18n/<locale>.json`).
    pub fn message_key(self) -> &'static str {
        match self {
            SinkError::WriteFailed => "export.error.writeFailed",
            SinkError::Gone => "export.error.destinationGone",
            SinkError::Cancelled => "export.error.cancelled",
            SinkError::DiskFull => "export.error.diskFull",
            SinkError::PermissionDenied => "export.error.permissionDenied",
            SinkError::SymlinkRefused => "export.error.symlinkRefused",
            SinkError::OutsideGrant => "export.error.outsideFolder",
            SinkError::AlreadyExists => "export.error.alreadyExists",
            SinkError::BadFileName => "export.error.badFileName",
            SinkError::VerifyFailed => "export.error.verifyFailed",
            SinkError::CleanupFailed => "export.error.cleanupFailed",
        }
    }
}

/// Outstanding grants. Lives in the host for the length of an app session.
#[derive(Debug, Default)]
pub struct GrantLedger {
    open: BTreeMap<GrantId, Grant>,
    used: BTreeSet<GrantId>,
    used_order: VecDeque<GrantId>,
}

impl GrantLedger {
    /// An empty ledger.
    pub fn new() -> GrantLedger {
        GrantLedger::default()
    }

    /// Record a grant after a person picked a destination for `format`.
    pub fn issue(
        &mut self,
        id: GrantId,
        format: Format,
        max_bytes: usize,
        origin: GrantOrigin,
    ) -> Result<(), ExportError> {
        if origin != GrantOrigin::PersonInHostDialog {
            return Err(ExportError::Grant {
                reason: "needs_a_person_to_choose_the_destination",
            });
        }
        if !format.is_built() {
            return Err(ExportError::FormatNotBuilt { format });
        }
        if max_bytes == 0 {
            return Err(ExportError::Grant {
                reason: "byte_budget_is_zero",
            });
        }
        if max_bytes > MAX_OUTPUT_BYTES {
            return Err(ExportError::too_large(Limit::GrantBytes));
        }
        if self.open.contains_key(&id) || self.used.contains(&id) {
            return Err(ExportError::Grant {
                reason: "id_already_issued",
            });
        }
        if self.open.len() >= MAX_OPEN_GRANTS {
            return Err(ExportError::too_large(Limit::OpenGrants));
        }
        self.open.insert(id, Grant { format, max_bytes });
        Ok(())
    }

    /// Withdraw a grant without using it (the person cancelled). The id cannot be issued again.
    pub fn revoke(&mut self, id: &GrantId) -> bool {
        match self.open.remove(id) {
            Some(_) => {
                self.remember_used(id.clone());
                true
            }
            None => false,
        }
    }

    /// Number of grants still open.
    pub fn open_count(&self) -> usize {
        self.open.len()
    }

    fn take(&mut self, id: &GrantId) -> Option<Grant> {
        let grant = self.open.remove(id)?;
        self.remember_used(id.clone());
        Some(grant)
    }

    /// Keep the most recent used ids so they are refused if offered again. Host ids come from a
    /// random source, so this is a second line of defence, not the only one.
    fn remember_used(&mut self, id: GrantId) {
        if self.used.insert(id.clone()) {
            self.used_order.push_back(id);
        }
        while self.used_order.len() > MAX_REMEMBERED_USED_GRANTS {
            if let Some(old) = self.used_order.pop_front() {
                self.used.remove(&old);
            }
        }
    }
}

fn refuse(reason: &'static str) -> ExportError {
    ExportError::Grant { reason }
}

/// Check that the outcome is internally consistent: the artifact bytes match the manifest
/// entry, the manifest text is the canonical form of the typed manifest, and the digest is the
/// tagged hash of that text. Any mismatch means the outcome was altered after [`crate::export`].
pub fn verify_outcome(outcome: &ExportOutcome) -> Result<(), ExportError> {
    let entry = match outcome.manifest.artifacts.as_slice() {
        [one] => one,
        _ => return Err(refuse("manifest_must_list_one_artifact")),
    };
    let bytes = &outcome.artifact.bytes;
    let sha = sha256_hex(bytes);
    if bytes.len() != entry.bytes || sha != entry.sha256 || sha != outcome.artifact.sha256 {
        return Err(refuse("artifact_hash_mismatch"));
    }
    if entry.path != outcome.artifact.path
        || entry.media_type != outcome.artifact.media_type
        || entry.fidelity != outcome.artifact.fidelity
        || outcome.artifact.media_type != outcome.manifest.format.media_type()
    {
        return Err(refuse("artifact_differs_from_manifest"));
    }
    let canonical = outcome.manifest.to_json()?.to_canonical_string()?;
    if canonical != outcome.manifest_json {
        return Err(refuse("manifest_text_differs_from_manifest"));
    }
    if tagged_sha256_hex(MANIFEST_TAG, outcome.manifest_json.as_bytes()) != outcome.manifest_digest
    {
        return Err(refuse("manifest_digest_mismatch"));
    }
    Ok(())
}

/// Redeem `id` for `outcome` and write through `sink`. The grant is consumed before any check
/// or write, whatever the result.
pub fn deliver(
    ledger: &mut GrantLedger,
    sink: &mut dyn ArtifactSink,
    id: &GrantId,
    outcome: &ExportOutcome,
) -> Result<Delivery, ExportError> {
    let grant = ledger.take(id).ok_or(refuse("unknown_or_already_used"))?;
    if grant.format != outcome.manifest.format {
        return Err(refuse("format_differs_from_grant"));
    }
    if outcome.artifact.bytes.len() > grant.max_bytes {
        return Err(refuse("artifact_larger_than_grant"));
    }
    verify_outcome(outcome)?;
    let delivery = Delivery {
        grant: id.clone(),
        format: grant.format,
        media_type: outcome.artifact.media_type,
        sha256: outcome.artifact.sha256.clone(),
        bytes: outcome.artifact.bytes.len(),
        manifest_digest: outcome.manifest_digest.clone(),
    };
    sink.write_export(
        &delivery,
        &outcome.artifact.bytes,
        outcome.manifest_json.as_bytes(),
    )
    .map_err(|e| refuse(e.reason()))?;
    Ok(delivery)
}
