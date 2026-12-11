// Copyright 2026 Ahmed Emara
// SPDX-License-Identifier: Apache-2.0

//! What an export covers (rev02 plan section 7, A4-014).
//!
//! Every export names its scope explicitly. For anything smaller than the whole project, the
//! host passes the selected object ids and the dependency graph of the source revision. The
//! scope is closed over that graph here: every object a selected object depends on, directly or
//! through others, is included and recorded; objects nothing selected depends on are left out;
//! a dependency that is missing from the graph refuses the export instead of producing a file
//! that cannot be restored on its own.
//!
//! This crate records the closed scope in the manifest. Loading the objects themselves (and
//! putting them in a native bundle) is the store's job (V4-03); it must export exactly
//! [`Scope::objects`] plus [`Scope::dependencies`].

use std::collections::{BTreeMap, BTreeSet};

use crate::error::{ExportError, Limit};
use crate::limits;
use crate::request::is_id;

/// The kind of thing exported.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScopeKind {
    /// Only a result, as displayed and in full precision.
    Result,
    /// A calculation with its method and inputs.
    Calculation,
    /// A graph's associated data table.
    GraphData,
    /// Selected notebook or project objects with their dependencies.
    SelectedObjects,
    /// The whole project revision.
    Project,
}

impl ScopeKind {
    /// Wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            ScopeKind::Result => "result",
            ScopeKind::Calculation => "calculation",
            ScopeKind::GraphData => "graph_data",
            ScopeKind::SelectedObjects => "selected_objects",
            ScopeKind::Project => "project",
        }
    }

    /// Parse the wire name.
    pub fn parse(s: &str) -> Option<ScopeKind> {
        [
            ScopeKind::Result,
            ScopeKind::Calculation,
            ScopeKind::GraphData,
            ScopeKind::SelectedObjects,
            ScopeKind::Project,
        ]
        .into_iter()
        .find(|k| k.as_str() == s)
    }
}

/// One node of the source revision's dependency graph, as the host's store reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GraphNode {
    pub id: String,
    pub depends_on: Vec<String>,
}

/// A closed export scope.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scope {
    kind: ScopeKind,
    objects: Vec<String>,
    dependencies: Vec<String>,
}

impl Scope {
    /// The whole project revision.
    pub fn project() -> Scope {
        Scope {
            kind: ScopeKind::Project,
            objects: Vec::new(),
            dependencies: Vec::new(),
        }
    }

    /// Close `selected` over `graph`.
    ///
    /// Refused when: `kind` is `Project` and objects are named (a project export takes the
    /// whole revision), any other kind names no object, an id is malformed or repeated, a
    /// selected object or a dependency is absent from the graph, or a limit is exceeded.
    pub fn close(
        kind: ScopeKind,
        selected: Vec<String>,
        graph: &[GraphNode],
    ) -> Result<Scope, ExportError> {
        if kind == ScopeKind::Project {
            if !selected.is_empty() || !graph.is_empty() {
                return Err(ExportError::invalid(
                    "scope.objects",
                    "project_scope_takes_the_whole_revision",
                ));
            }
            return Ok(Scope::project());
        }
        if selected.is_empty() {
            return Err(ExportError::invalid("scope.objects", "at_least_one_object"));
        }
        if selected.len() > limits::MAX_OBJECTS || graph.len() > limits::MAX_OBJECTS {
            return Err(ExportError::too_large(Limit::Objects));
        }
        let mut edges = 0usize;
        let mut index: BTreeMap<&str, &[String]> = BTreeMap::new();
        for (i, node) in graph.iter().enumerate() {
            if !is_id(&node.id) {
                return Err(ExportError::invalid(
                    format!("scope.graph[{i}].id"),
                    "bad_id",
                ));
            }
            for (j, d) in node.depends_on.iter().enumerate() {
                if !is_id(d) {
                    return Err(ExportError::invalid(
                        format!("scope.graph[{i}].dependsOn[{j}]"),
                        "bad_id",
                    ));
                }
            }
            edges = edges.saturating_add(node.depends_on.len());
            if edges > limits::MAX_DEPENDENCY_EDGES {
                return Err(ExportError::too_large(Limit::DependencyEdges));
            }
            if index.insert(&node.id, &node.depends_on).is_some() {
                return Err(ExportError::invalid(
                    format!("scope.graph[{i}].id"),
                    "duplicate_id",
                ));
            }
        }
        let mut chosen = BTreeSet::new();
        for (i, id) in selected.iter().enumerate() {
            if !is_id(id) {
                return Err(ExportError::invalid(
                    format!("scope.objects[{i}]"),
                    "bad_id",
                ));
            }
            if !index.contains_key(id.as_str()) {
                return Err(ExportError::invalid(
                    format!("scope.objects[{i}]"),
                    "not_in_source_revision",
                ));
            }
            if !chosen.insert(id.as_str()) {
                return Err(ExportError::invalid(
                    format!("scope.objects[{i}]"),
                    "duplicate_id",
                ));
            }
        }
        // Iterative walk; cycles end because each id is visited once.
        let mut seen: BTreeSet<&str> = chosen.clone();
        let mut stack: Vec<&str> = chosen.iter().copied().collect();
        while let Some(id) = stack.pop() {
            let deps = index.get(id).copied().unwrap_or(&[]);
            for d in deps {
                if !index.contains_key(d.as_str()) {
                    return Err(ExportError::invalid(
                        "scope.graph",
                        "dependency_missing_from_source_revision",
                    ));
                }
                if seen.insert(d.as_str()) {
                    stack.push(d.as_str());
                }
            }
        }
        let dependencies = seen.difference(&chosen).map(|s| s.to_string()).collect();
        Ok(Scope {
            kind,
            objects: chosen.iter().map(|s| s.to_string()).collect(),
            dependencies,
        })
    }

    /// Scope kind.
    pub fn kind(&self) -> ScopeKind {
        self.kind
    }

    /// Selected object ids, sorted.
    pub fn objects(&self) -> &[String] {
        &self.objects
    }

    /// Ids pulled in because a selected object depends on them, sorted, excluding `objects`.
    pub fn dependencies(&self) -> &[String] {
        &self.dependencies
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: &str, deps: &[&str]) -> GraphNode {
        GraphNode {
            id: id.to_string(),
            depends_on: deps.iter().map(|d| d.to_string()).collect(),
        }
    }

    #[test]
    fn closes_transitively_and_ignores_cycles() {
        let g = [
            node("a", &["b"]),
            node("b", &["c", "a"]),
            node("c", &[]),
            node("x", &["c"]),
        ];
        let s = Scope::close(ScopeKind::SelectedObjects, vec!["a".into()], &g).unwrap();
        assert_eq!(s.objects(), ["a"]);
        assert_eq!(s.dependencies(), ["b", "c"]);
    }
}
