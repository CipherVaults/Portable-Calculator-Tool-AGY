// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! Hard limits. Every limit refuses the whole export with `too_large`; nothing is truncated.
//!
//! `MAX_ROWS` (100,000 export rows) and `MAX_OUTPUT_BYTES` (128 MiB) are the caps agreed for
//! v4.0. The other values are proposed by this lane and recorded as open for confirmation.

/// Data rows per export (the header row is not counted).
pub const MAX_ROWS: usize = 100_000;
/// Columns per table.
pub const MAX_COLUMNS: usize = 1_024;
/// Cells per table (rows x columns).
pub const MAX_CELLS: usize = 10_000_000;
/// Bytes of one text or exact-expression cell.
pub const MAX_TEXT_BYTES: usize = 1024 * 1024;
/// Bytes of one decimal number string.
pub const MAX_NUMBER_BYTES: usize = 4096;
/// Bytes of the table title.
pub const MAX_TITLE_BYTES: usize = 1024;
/// Bytes of one column name.
pub const MAX_COLUMN_NAME_BYTES: usize = 1024;
/// Bytes of one unit label.
pub const MAX_UNIT_BYTES: usize = 128;
/// Bytes of one approximation provenance label.
pub const MAX_PROVENANCE_BYTES: usize = 64;
/// Number of warnings carried by a table.
pub const MAX_WARNINGS: usize = 100;
/// Bytes of one warning carried into the manifest's `warnings` list.
pub const MAX_WARNING_BYTES: usize = 480;
/// Bytes of one produced artifact (checked while writing, not after).
pub const MAX_OUTPUT_BYTES: usize = 128 * 1024 * 1024;
/// Bytes of the table JSON accepted by [`crate::ExportTable::from_json`], checked before parsing.
pub const MAX_TABLE_JSON_BYTES: usize = 128 * 1024 * 1024;
/// Bytes of the request JSON accepted by [`crate::ExportRequest::from_json`], checked before parsing.
pub const MAX_REQUEST_JSON_BYTES: usize = 16 * 1024 * 1024;
/// Object ids named in one request, and nodes in the dependency graph sent with it.
pub const MAX_OBJECTS: usize = 10_000;
/// Dependency edges in the graph sent with a request.
pub const MAX_DEPENDENCY_EDGES: usize = 100_000;
/// Receipt ids recorded in one export's provenance.
pub const MAX_RECEIPTS: usize = 10_000;
/// Method descriptors recorded in one export's provenance.
pub const MAX_METHODS: usize = 256;
/// Open (issued, not yet used) file grants held by one ledger.
pub const MAX_OPEN_GRANTS: usize = 64;
/// Used grant ids a ledger remembers so they cannot be issued again.
pub const MAX_REMEMBERED_USED_GRANTS: usize = 4_096;
/// Approximate-cell locations spelled out in a manifest note (the count is always exact).
pub const MAX_LISTED_LOCATIONS: usize = 20;
