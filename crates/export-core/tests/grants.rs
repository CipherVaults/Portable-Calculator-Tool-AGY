// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! The file-grant model: only a person can open a destination, each grant is used once, and
//! the bytes written are exactly the bytes the manifest describes, with the manifest after them.

use export_core::grant::{
    deliver, verify_outcome, ArtifactSink, Delivery, GrantId, GrantLedger, GrantOrigin, SinkError,
};
use export_core::limits::{MAX_OPEN_GRANTS, MAX_OUTPUT_BYTES, MAX_REMEMBERED_USED_GRANTS};
use export_core::{
    export, sha256_hex, tagged_sha256_hex, Cell, Column, Decimal, ExportError, ExportOptions,
    ExportRequest, ExportTable, Format, Limit, Scope, MANIFEST_TAG,
};

const REV: &str = "sha256:3333333333333333333333333333333333333333333333333333333333333333";

#[derive(Default)]
struct MemSink {
    written: Vec<(Delivery, Vec<u8>, Vec<u8>)>,
    fail_with: Option<SinkError>,
}

impl ArtifactSink for MemSink {
    fn write_export(
        &mut self,
        delivery: &Delivery,
        artifact: &[u8],
        manifest_json: &[u8],
    ) -> Result<(), SinkError> {
        if let Some(e) = self.fail_with {
            return Err(e);
        }
        self.written
            .push((delivery.clone(), artifact.to_vec(), manifest_json.to_vec()));
        Ok(())
    }
}

fn outcome(format: Format) -> export_core::ExportOutcome {
    let t = ExportTable::new(
        None,
        vec![Column::new("n", None)],
        vec![vec![Cell::Number(Decimal::parse("-3").unwrap())]],
        vec![],
    )
    .unwrap();
    let r =
        ExportRequest::new("p", REV, Scope::project(), format, ExportOptions::default()).unwrap();
    export(&r, &t).unwrap()
}

fn id(n: usize) -> GrantId {
    GrantId::new(&format!("grant-{n:016}")).unwrap()
}

#[test]
fn person_grant_delivers_exact_bytes_once() {
    let mut ledger = GrantLedger::new();
    let mut sink = MemSink::default();
    let out = outcome(Format::Csv);
    ledger
        .issue(id(1), Format::Csv, 1024, GrantOrigin::PersonInHostDialog)
        .unwrap();
    let d = deliver(&mut ledger, &mut sink, &id(1), &out).unwrap();
    assert_eq!(d.sha256, out.artifact.sha256);
    assert_eq!(d.bytes, out.artifact.bytes.len());
    assert_eq!(d.manifest_digest, out.manifest_digest);
    assert_eq!(sink.written.len(), 1);
    assert_eq!(
        sha256_hex(&sink.written[0].1),
        out.manifest.artifacts[0].sha256
    );
    assert_eq!(sink.written[0].2, out.manifest_json.as_bytes());
    assert_eq!(
        tagged_sha256_hex(MANIFEST_TAG, &sink.written[0].2),
        d.manifest_digest
    );
    // Single use.
    let again = deliver(&mut ledger, &mut sink, &id(1), &out).unwrap_err();
    assert_eq!(again.reason(), Some("unknown_or_already_used"));
    assert_eq!(sink.written.len(), 1);
}

#[test]
fn assistant_cannot_open_a_destination() {
    let mut ledger = GrantLedger::new();
    let e = ledger
        .issue(id(1), Format::Csv, 1024, GrantOrigin::Assistant)
        .unwrap_err();
    assert_eq!(e.reason(), Some("needs_a_person_to_choose_the_destination"));
    assert_eq!(ledger.open_count(), 0);
}

#[test]
fn mismatches_are_refused_and_still_consume_the_grant() {
    let mut ledger = GrantLedger::new();
    let mut sink = MemSink::default();
    ledger
        .issue(id(1), Format::Json, 1024, GrantOrigin::PersonInHostDialog)
        .unwrap();
    let e = deliver(&mut ledger, &mut sink, &id(1), &outcome(Format::Csv)).unwrap_err();
    assert_eq!(e.reason(), Some("format_differs_from_grant"));
    assert_eq!(ledger.open_count(), 0);

    ledger
        .issue(id(2), Format::Csv, 3, GrantOrigin::PersonInHostDialog)
        .unwrap();
    let e = deliver(&mut ledger, &mut sink, &id(2), &outcome(Format::Csv)).unwrap_err();
    assert_eq!(e.reason(), Some("artifact_larger_than_grant"));

    let mut tampered = outcome(Format::Csv);
    tampered.artifact.bytes[0] ^= 1;
    ledger
        .issue(id(3), Format::Csv, 1024, GrantOrigin::PersonInHostDialog)
        .unwrap();
    let e = deliver(&mut ledger, &mut sink, &id(3), &tampered).unwrap_err();
    assert_eq!(e.reason(), Some("artifact_hash_mismatch"));
    assert!(sink.written.is_empty());
}

/// Every way of making the outcome disagree with itself is refused before any write.
#[test]
fn outcome_must_agree_with_its_manifest() {
    let good = outcome(Format::Csv);
    assert_eq!(verify_outcome(&good), Ok(()));
    let reason = |o: &export_core::ExportOutcome| verify_outcome(o).unwrap_err().reason();

    // Bytes and their own hash swapped together, but the manifest still names the old file.
    let mut t = good.clone();
    t.artifact.bytes = b"=cmd()\r\n".to_vec();
    t.artifact.sha256 = sha256_hex(&t.artifact.bytes);
    assert_eq!(reason(&t), Some("artifact_hash_mismatch"));

    // Manifest entry edited to match the swapped bytes, but the manifest text was not.
    let mut t2 = t.clone();
    t2.manifest.artifacts[0].sha256 = t2.artifact.sha256.clone();
    t2.manifest.artifacts[0].bytes = t2.artifact.bytes.len();
    assert_eq!(reason(&t2), Some("manifest_text_differs_from_manifest"));

    // Text regenerated too, but the digest still names the old manifest.
    let mut t3 = t2.clone();
    t3.manifest_json = t3
        .manifest
        .to_json()
        .unwrap()
        .to_canonical_string()
        .unwrap();
    assert_eq!(reason(&t3), Some("manifest_digest_mismatch"));

    let mut t4 = good.clone();
    t4.artifact.media_type = "text/plain";
    assert_eq!(reason(&t4), Some("artifact_differs_from_manifest"));

    let mut t5 = good.clone();
    t5.artifact.path = "artifacts/other.csv".to_string();
    assert_eq!(reason(&t5), Some("artifact_differs_from_manifest"));

    let mut t6 = good.clone();
    t6.manifest.artifacts.push(t6.manifest.artifacts[0].clone());
    assert_eq!(reason(&t6), Some("manifest_must_list_one_artifact"));

    let mut t7 = good.clone();
    t7.manifest_digest = sha256_hex(t7.manifest_json.as_bytes());
    assert_eq!(reason(&t7), Some("manifest_digest_mismatch"));

    // A tampered outcome is refused by deliver, and the grant is still used up.
    let mut ledger = GrantLedger::new();
    let mut sink = MemSink::default();
    ledger
        .issue(id(9), Format::Csv, 1024, GrantOrigin::PersonInHostDialog)
        .unwrap();
    let e = deliver(&mut ledger, &mut sink, &id(9), &t3).unwrap_err();
    assert_eq!(e.reason(), Some("manifest_digest_mismatch"));
    assert!(sink.written.is_empty());
    assert_eq!(ledger.open_count(), 0);
}

#[test]
fn failed_write_consumes_the_grant() {
    let mut ledger = GrantLedger::new();
    let mut sink = MemSink {
        fail_with: Some(SinkError::WriteFailed),
        ..MemSink::default()
    };
    ledger
        .issue(id(1), Format::Csv, 1024, GrantOrigin::PersonInHostDialog)
        .unwrap();
    let e = deliver(&mut ledger, &mut sink, &id(1), &outcome(Format::Csv)).unwrap_err();
    assert_eq!(e.reason(), Some("write_failed"));
    sink.fail_with = None;
    assert!(deliver(&mut ledger, &mut sink, &id(1), &outcome(Format::Csv)).is_err());
}

#[test]
fn sink_failures_report_their_own_reason() {
    let cases = [
        (SinkError::Gone, "destination_gone"),
        (SinkError::Cancelled, "cancelled"),
        (SinkError::DiskFull, "disk_full"),
        (SinkError::PermissionDenied, "permission_denied"),
        (SinkError::SymlinkRefused, "symlink_refused"),
        (SinkError::OutsideGrant, "outside_granted_folder"),
        (SinkError::AlreadyExists, "already_exists"),
        (SinkError::BadFileName, "bad_file_name"),
        (SinkError::VerifyFailed, "verify_failed"),
    ];
    let mut ledger = GrantLedger::new();
    for (n, (err, reason)) in cases.into_iter().enumerate() {
        let mut sink = MemSink {
            fail_with: Some(err),
            ..MemSink::default()
        };
        ledger
            .issue(id(n), Format::Csv, 1024, GrantOrigin::PersonInHostDialog)
            .unwrap();
        let e = deliver(&mut ledger, &mut sink, &id(n), &outcome(Format::Csv)).unwrap_err();
        assert_eq!(e, ExportError::Grant { reason });
    }
}

#[test]
fn issue_rules() {
    let mut ledger = GrantLedger::new();
    let person = GrantOrigin::PersonInHostDialog;
    assert_eq!(
        ledger.issue(id(1), Format::Pdf, 10, person),
        Err(ExportError::FormatNotBuilt {
            format: Format::Pdf
        })
    );
    assert_eq!(
        ledger.issue(id(1), Format::Csv, 0, person),
        Err(ExportError::Grant {
            reason: "byte_budget_is_zero"
        })
    );
    assert_eq!(
        ledger.issue(id(1), Format::Csv, MAX_OUTPUT_BYTES + 1, person),
        Err(ExportError::TooLarge {
            limit: Limit::GrantBytes
        })
    );
    ledger.issue(id(1), Format::Csv, 10, person).unwrap();
    assert_eq!(
        ledger
            .issue(id(1), Format::Csv, 10, person)
            .unwrap_err()
            .reason(),
        Some("id_already_issued")
    );
    assert!(ledger.revoke(&id(1)));
    assert!(!ledger.revoke(&id(1)));
    // A revoked or used id is never issued again.
    assert_eq!(
        ledger
            .issue(id(1), Format::Csv, 10, person)
            .unwrap_err()
            .reason(),
        Some("id_already_issued")
    );
    for n in 100..100 + MAX_OPEN_GRANTS {
        ledger.issue(id(n), Format::Csv, 10, person).unwrap();
    }
    assert_eq!(
        ledger.issue(id(100 + MAX_OPEN_GRANTS), Format::Csv, 10, person),
        Err(ExportError::TooLarge {
            limit: Limit::OpenGrants
        })
    );
}

#[test]
fn grant_ids_are_opaque_tokens_not_paths() {
    for bad in [
        "short",
        "../../etc/passwd/xxxxxxxx",
        "C:\\Users\\x\\file.csv",
        "a b c d e f g h i",
    ] {
        assert!(GrantId::new(bad).is_err(), "{bad}");
    }
    assert!(GrantId::new("abcdEFGH_1234-xyz").is_ok());
}

#[test]
fn used_ids_stay_refused_up_to_the_remembered_count() {
    let mut ledger = GrantLedger::new();
    let person = GrantOrigin::PersonInHostDialog;
    let mut sink = MemSink::default();
    let out = outcome(Format::Csv);
    ledger.issue(id(0), Format::Csv, 1024, person).unwrap();
    deliver(&mut ledger, &mut sink, &id(0), &out).unwrap();
    assert!(ledger.issue(id(0), Format::Csv, 1024, person).is_err());
    // Older ids are forgotten only after this many newer ones were used.
    for n in 1..=MAX_REMEMBERED_USED_GRANTS {
        ledger.issue(id(n), Format::Csv, 1024, person).unwrap();
        assert!(ledger.revoke(&id(n)));
    }
    assert!(ledger.issue(id(1), Format::Csv, 1024, person).is_err());
    assert!(ledger.issue(id(0), Format::Csv, 1024, person).is_ok());
    assert_eq!(MAX_REMEMBERED_USED_GRANTS, 4_096);
}
