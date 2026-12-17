//! Pure, deterministic `libm`-only Interactive Graphing engine for Portable Calculator Tool.
//!
//! Guarantees:
//! - `#![forbid(unsafe_code)]`, zero panicking calls in non-test `src/`.
//! - Depends exclusively on `libm` and `serde`.
//! - Uses exclusively `libm::*` transcendentals so native x86_64/arm64 and
//!   `wasm32-unknown-unknown` produce 100% bit-identical IEEE-754 outputs.
//! - Supports up to 6 simultaneous `y = f(x)` functions with bytecode compilation,
//!   discontinuity / pole / domain boundary detection, roots, y-intercepts,
//!   pairwise intersections, cursor trace (`dy/dx`), and deterministic Table of Values.
#![forbid(unsafe_code)]

pub mod assurance;
pub mod compiler;
pub mod conic;
pub mod explore;
pub mod geometry;
pub mod instrument;
pub mod numerical;
pub mod sampler;
pub mod simulation;
pub mod spatial;

pub use compiler::{
    compile, AngleUnit, CompiledProgram, DerivativeStatus, GraphError, GraphSpan, OpCode,
    MAX_DEPTH, MAX_EXPR_BYTES, MAX_OPS, MAX_STACK, MAX_TOKENS,
};
pub use sampler::{
    sample, table, trace, CurveSample, FunctionSpec, IntersectionPoint, SampleRequest,
    SampleResult, TableColumn, TableRequest, TableResult, TableRow, TraceRequest, TraceResult,
    TraceSnap, TraceValue, DEFAULT_PIXEL_WIDTH, MAX_FUNCTIONS, MAX_PIXEL_WIDTH, MAX_TABLE_ROWS,
    MIN_PIXEL_WIDTH,
};

/// Decoupled engine crate version reported by `meta.versions`.
pub const ENGINE_VERSION: &str = "1.0.0";

#[cfg(test)]
mod tests {
    use super::*;

    fn fn_spec(id: &str, expr: &str) -> FunctionSpec {
        FunctionSpec {
            id: id.to_string(),
            expression: expr.to_string(),
            enabled: true,
            x_expression: None,
            plot_type: None,
            parameter_min: None,
            parameter_max: None,
            parameter_pitch: None,
            x_min: None,
            x_max: None,
        }
    }

    #[test]
    fn exponent_signs_keep_the_number_and_the_original_byte_offsets() {
        let eval = |source| compile(source, AngleUnit::Rad).unwrap().eval(2.);
        for literal in ["1e-3", "1e−3", "1E−3", ".1E−2"] {
            assert_eq!(eval(literal), 0.001, "{literal}");
        }
        assert_eq!(eval("1e−3x"), 0.002);
        assert_eq!(eval("x^1e−3"), eval("x^0.001"));
        assert!((eval("(-32)^2e−1") + 2.).abs() < 1e-14);
        assert_eq!(eval("1e − 3"), eval("e-3"));
        assert_eq!(eval("1e−x"), eval("e-x"));
        assert_eq!(eval("e−3"), eval("e-3"));
        assert_eq!(eval("1e−2e−1"), eval("0.01*e-1"));
    }

    #[test]
    fn adjacent_number_literals_require_an_operator() {
        for (expr, start, end) in [
            ("1.2.3", 3, 5),
            ("1..3", 2, 4),
            (".2.8", 2, 4),
            ("1.0e-3.5", 6, 8),
            ("1.0e−3.5", 8, 10),
            ("1e2.5", 3, 5),
            ("12 345", 3, 6),
            ("2 1/3", 2, 3),
            ("1\t2", 2, 3),
            ("1\u{202f}000", 4, 7),
            ("π+sin(3.4.5)", 10, 12),
        ] {
            let err = compile(expr, AngleUnit::Deg).unwrap_err();
            assert_eq!(err.code, "syntax_error", "{expr}");
            assert_eq!(err.span, Some(GraphSpan { start, end }), "{expr}");
        }
        for expr in [
            "(2)3", "2π", "2e", "2e3", "1.2e-3", "2sin(30)", "2. * .5", "2+1/3",
        ] {
            assert!(compile(expr, AngleUnit::Deg).is_ok(), "{expr}");
        }
    }

    #[test]
    fn bytecode_compiler_handles_precedence_implicit_mul_and_angle_units() {
        let p = compile("2x^2 - 3x + 1", AngleUnit::Rad).unwrap();
        assert!((p.eval(3.0) - 10.0).abs() < 1e-12);

        let neg_sq = compile("-x^2", AngleUnit::Rad).unwrap();
        assert_eq!(neg_sq.eval(3.0), -9.0);

        let imp = compile("3sin(x)", AngleUnit::Deg).unwrap();
        assert!((imp.eval(30.0) - 1.5).abs() < 1e-12);

        let grad = compile("cos(x)", AngleUnit::Grad).unwrap();
        assert_eq!(grad.eval(100.0), 0.0);

        let damped = compile("exp(-x^2/4)*cos(4x)", AngleUnit::Rad).unwrap();
        assert!((damped.eval(0.0) - 1.0).abs() < 1e-12);

        let lhs = compile("y = 2x + 5", AngleUnit::Rad).unwrap();
        assert_eq!(lhs.eval(4.0), 13.0);
    }

    #[test]
    fn graph_removes_paired_offsets_without_discarding_the_measured_term() {
        for (formula, expected) in [
            ("(1e20+1)-1e20", 1.0),
            ("(1e20+x)-1e20", 0.125),
            ("x+1e20-1e20", 0.125),
            ("1e20-(1e20+x)", -0.125),
            ("-(-1e20-x)-1e20", 0.125),
            ("1e20-(1e20-x)", 0.125),
            ("(1e20+x+7)-(1e20+2)", 5.125),
            ("(1e20+1e90+3)-(1e90+1e20+2)", 1.0),
            ("(1e20+x*x)-1e20", 0.015625),
            ("1/((1e20+1)-1e20)", 1.0),
            ("1e20+(1/(x+1))-1e20", 1.0 / 1.125),
            ("(1e20+1e-310)-1e20", 1e-310),
        ] {
            let p = compile(formula, AngleUnit::Rad).unwrap();
            assert_eq!(p.eval(0.125), expected, "{formula}");
        }
        let p = compiler::compile_bound("a+x-a", AngleUnit::Rad, &[("a", 1e20)]).unwrap();
        assert_eq!(p.op_count(), 5);
        assert_eq!(p.eval(f64::MAX), f64::MAX);
        assert_eq!(p.eval(f64::from_bits(1)), f64::from_bits(1));
    }

    #[test]
    fn graph_offsets_respect_domains_powers_and_intermediate_overflow() {
        let eval = |s: &str, x| compile(s, AngleUnit::Rad).unwrap().eval(x);
        assert!(!eval("1e20+1/(x-1)-1e20", 1.).is_finite());
        assert!(eval("1e20+sqrt(x)-1e20", -1.).is_nan());
        assert!(!eval("(1e308+1e308)-1e308", 0.).is_finite());
        assert!(!eval("(x+1e308)-1e308", f64::MAX).is_finite());
        assert!(!eval("(x+1e20)+(x-1e20)", f64::MAX).is_finite());
        assert_eq!(eval("1e20+x*1e20", 2.), 3e20);
        assert_eq!(eval("(1e20+x)*2-1e20", 1.), 1e20);
        assert_eq!(eval("abs(1e20+x)-1e20", -2e20), 0.);
        assert_eq!(eval("1e20+(x^(1/3))-1e20", -8.), -2.);
        assert!(eval("1e20+(x^0.3333333333333333)-1e20", -8.).is_nan());
        assert_eq!(eval("(x+1e20)-2e20", 1e20), 0.);
        assert_eq!(eval("x+1e20+1e20", 0.), 2e20);
        assert!(compile("1e20+bad-1e20", AngleUnit::Rad).is_err());
        let long = "1e20-1e20+".repeat(128) + "x";
        assert!(compile(&long, AngleUnit::Rad).is_err());
    }

    #[test]
    fn parametric_errors_identify_the_coordinate_and_keep_other_values() {
        let pair = |id, x: &str, y| {
            let mut spec = fn_spec(id, y);
            spec.plot_type = Some(sampler::PlotType::Parametric);
            spec.x_expression = Some(x.to_string());
            spec
        };
        let result = table(&TableRequest {
            functions: vec![
                fn_spec("f1", "2x"),
                pair("f2", "π+1.2.3", "t"),
                pair("f3", "t", "1 2"),
            ],
            plot_type: sampler::PlotType::Rect,
            xs: Some(vec![2.0]),
            x_start: None,
            x_step: None,
            count: None,
            angle_unit: AngleUnit::Rad,
            derivatives: false,
        })
        .unwrap();
        let x = result.columns[1].error.as_ref().unwrap();
        assert_eq!(x.field.as_deref(), Some("xExpression"));
        assert_eq!(x.span, Some(GraphSpan { start: 6, end: 8 }));
        let y = result.columns[2].error.as_ref().unwrap();
        assert_eq!(y.field.as_deref(), Some("expression"));
        assert_eq!(y.span, Some(GraphSpan { start: 2, end: 3 }));
        assert_eq!(result.rows[0].values, [Some(4.0), None, None]);
    }

    #[test]
    fn compiler_enforces_depth_length_and_reports_exact_span() {
        let deep = "(".repeat(MAX_DEPTH + 5) + "x" + &")".repeat(MAX_DEPTH + 5);
        let err = compile(&deep, AngleUnit::Rad).unwrap_err();
        assert_eq!(err.code, "expression_too_deep");

        let long = "x+".repeat(MAX_EXPR_BYTES);
        let err = compile(&long, AngleUnit::Rad).unwrap_err();
        assert_eq!(err.code, "expression_too_long");

        let bad = compile("sin(x) + bogus(x)", AngleUnit::Rad).unwrap_err();
        assert_eq!(bad.code, "unknown_identifier");
        assert_eq!(bad.span, Some(GraphSpan { start: 9, end: 14 }));
    }

    #[test]
    fn reciprocal_and_tan_split_at_poles_without_bogus_vertical_lines() {
        let res = sample(&SampleRequest {
            functions: vec![fn_spec("f1", "1/x")],
            x_min: -10.0,
            x_max: 10.0,
            y_min: -10.0,
            y_max: 10.0,
            plot_type: Default::default(),
            parameter_min: None,
            parameter_max: None,
            integral: None,
            parameter_pitch: None,
            x_scale: None,
            y_scale: None,
            extrema: false,
            pixel_width: 1200,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        let c = &res.curves[0];
        assert!(c.error.is_none());
        assert_eq!(
            c.segments.len(),
            2,
            "1/x should split into 2 segments around x=0"
        );
        // No segment should ever cross x=0!
        for seg in &c.segments {
            let min_x = seg.iter().map(|p| p[0]).fold(f64::INFINITY, f64::min);
            let max_x = seg.iter().map(|p| p[0]).fold(f64::NEG_INFINITY, f64::max);
            assert!(
                max_x < 0.0 || min_x > 0.0,
                "segment crossed pole x=0: [{min_x}, {max_x}]"
            );
        }

        // tan(x) over [-4, 4] has poles at -pi/2 (-1.5708) and +pi/2 (+1.5708) -> 3 branches
        let tan_res = sample(&SampleRequest {
            functions: vec![fn_spec("f1", "tan(x)")],
            x_min: -4.0,
            x_max: 4.0,
            y_min: -10.0,
            y_max: 10.0,
            plot_type: Default::default(),
            parameter_min: None,
            parameter_max: None,
            integral: None,
            parameter_pitch: None,
            x_scale: None,
            y_scale: None,
            extrema: false,
            pixel_width: 1200,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        let tc = &tan_res.curves[0];
        assert!(tc.segments.len() >= 3);
        let half_pi = core::f64::consts::FRAC_PI_2;
        for seg in &tc.segments {
            for win in seg.windows(2) {
                assert!(
                    !(win[0][0] < half_pi && win[1][0] > half_pi),
                    "tan(x) crossed pole +pi/2"
                );
                assert!(
                    !(win[0][0] < -half_pi && win[1][0] > -half_pi),
                    "tan(x) crossed pole -pi/2"
                );
            }
        }
    }

    #[test]
    fn domain_boundaries_step_jumps_roots_and_intersections_work() {
        // sqrt(x) domain [0, inf)
        let sq = sample(&SampleRequest {
            functions: vec![fn_spec("f1", "sqrt(x)")],
            x_min: -5.0,
            x_max: 10.0,
            y_min: -5.0,
            y_max: 5.0,
            plot_type: Default::default(),
            parameter_min: None,
            parameter_max: None,
            integral: None,
            parameter_pitch: None,
            x_scale: None,
            y_scale: None,
            extrema: false,
            pixel_width: 600,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        let c_sq = &sq.curves[0];
        assert_eq!(c_sq.segments.len(), 1);
        assert!(c_sq.segments[0][0][0] >= 0.0 && c_sq.segments[0][0][0] <= 1e-4);

        // floor(x) step jumps on [-3, 3] -> splits at integer steps
        let fl = sample(&SampleRequest {
            functions: vec![fn_spec("f1", "floor(x)")],
            x_min: -3.0,
            x_max: 3.0,
            y_min: -5.0,
            y_max: 5.0,
            plot_type: Default::default(),
            parameter_min: None,
            parameter_max: None,
            integral: None,
            parameter_pitch: None,
            x_scale: None,
            y_scale: None,
            extrema: false,
            pixel_width: 600,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        assert!(
            fl.curves[0].segments.len() >= 6,
            "floor(x) on [-3, 3] should split into >= 6 horizontal steps, got {}",
            fl.curves[0].segments.len()
        );

        // Roots of x^2 - 4 at -2, +2 and intersections of x^2 and 2x + 3 at (-1, 1) and (3, 9)
        let ri = sample(&SampleRequest {
            functions: vec![
                fn_spec("f1", "x^2 - 4"),
                fn_spec("f2", "x^2"),
                fn_spec("f3", "2x + 3"),
            ],
            x_min: -10.0,
            x_max: 10.0,
            y_min: -10.0,
            y_max: 12.0,
            plot_type: Default::default(),
            parameter_min: None,
            parameter_max: None,
            integral: None,
            parameter_pitch: None,
            x_scale: None,
            y_scale: None,
            extrema: false,
            pixel_width: 1200,
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        let r0 = &ri.curves[0].roots;
        assert_eq!(r0.len(), 2);
        assert!((r0[0] - (-2.0)).abs() < 1e-7);
        assert!((r0[1] - 2.0).abs() < 1e-7);
        assert_eq!(ri.curves[0].y_intercept, Some(-4.0));

        let f2_f3: Vec<&IntersectionPoint> = ri
            .intersections
            .iter()
            .filter(|p| p.fn_a == "f2" && p.fn_b == "f3")
            .collect();
        assert_eq!(f2_f3.len(), 2);
        assert!((f2_f3[0].x - (-1.0)).abs() < 1e-7 && (f2_f3[0].y - 1.0).abs() < 1e-7);
        assert!((f2_f3[1].x - 3.0).abs() < 1e-7 && (f2_f3[1].y - 9.0).abs() < 1e-7);
    }

    #[test]
    fn trace_and_table_compute_exact_values_and_derivatives() {
        let tr = trace(&TraceRequest {
            functions: vec![fn_spec("f1", "x^2 - 4")],
            x: 2.0,
            angle_unit: AngleUnit::Rad,
            plot_type: Default::default(),
            snap_x_range: Some([-10.0, 10.0]),
        })
        .unwrap();
        assert_eq!(tr.values[0].y, Some(0.0));
        assert!((tr.values[0].dy_dx.unwrap() - 4.0).abs() < 1e-6);

        let tb = table(&TableRequest {
            functions: vec![fn_spec("f1", "2x + 1"), fn_spec("f2", "1/x")],
            x_start: Some(-1.0),
            x_step: Some(1.0),
            xs: None,
            plot_type: Default::default(),
            derivatives: false,
            count: Some(3),
            angle_unit: AngleUnit::Rad,
        })
        .unwrap();
        assert_eq!(tb.rows.len(), 3);
        assert_eq!(tb.rows[0].x, -1.0);
        assert_eq!(tb.rows[0].values, vec![Some(-1.0), Some(-1.0)]);
        assert_eq!(tb.rows[1].x, 0.0);
        assert_eq!(tb.rows[1].values, vec![Some(1.0), None]);
        assert_eq!(tb.rows[2].x, 1.0);
        assert_eq!(tb.rows[2].values, vec![Some(3.0), Some(1.0)]);
    }

    #[test]
    fn mg01_precedence_and_ad_derivatives_cover_edge_cases() {
        let p_imp = compile("6/2(1+2)", AngleUnit::Rad).unwrap();
        assert_eq!(p_imp.eval(0.0), 1.0);

        let p_exp = compile("6/2*(1+2)", AngleUnit::Rad).unwrap();
        assert_eq!(p_exp.eval(0.0), 9.0);

        let p_trig = compile("sin(x)/2cos(x)", AngleUnit::Rad).unwrap();
        assert!((p_trig.eval(1.0) - 0.5 * libm::tan(1.0)).abs() < 1e-12);

        let p_pow = compile("2^-x^2", AngleUnit::Rad).unwrap();
        assert!((p_pow.eval(2.0) - libm::pow(2.0, -4.0)).abs() < 1e-12);

        let offset = compile("1e20 + x", AngleUnit::Rad).unwrap();
        assert_eq!(numerical::derivative(&offset, 0.0).unwrap(), 1.0);

        let abs_prog = compile("abs(x)", AngleUnit::Rad).unwrap();
        assert!(numerical::derivative(&abs_prog, 0.0).is_err());

        let tr = trace(&TraceRequest {
            functions: vec![
                fn_spec("f1", "abs(x)"),
                fn_spec("f2", "cbrt(x)"),
                fn_spec("f3", "cbrt(x)^2"),
                fn_spec("f4", "sqrt(x^2)"),
                fn_spec("f5", "abs(x^2)"),
            ],
            x: 0.0,
            angle_unit: AngleUnit::Rad,
            plot_type: Default::default(),
            snap_x_range: None,
        })
        .unwrap();
        assert_eq!(tr.values[0].derivative_status, Some(DerivativeStatus::Cusp));
        assert_eq!(
            tr.values[1].derivative_status,
            Some(DerivativeStatus::Vertical)
        );
        assert_eq!(tr.values[2].derivative_status, Some(DerivativeStatus::Cusp));
        assert_eq!(tr.values[3].derivative_status, Some(DerivativeStatus::Cusp));
        assert_eq!(
            tr.values[4].derivative_status,
            Some(DerivativeStatus::Finite)
        );
        assert_eq!(tr.values[4].dy_dx, Some(0.0));
    }

    #[test]
    fn temme_gamma_and_beta_small_tail_are_continuous_across_boundaries() {
        use numerical::distribution::{evaluate, Family, Probability, Query};
        // Overlap check across Temme boundary (a = 199 vs a = 200 vs a = 500)
        for &(lam, k) in &[
            (199.0, 198.0),
            (200.0, 200.0),
            (500.0, 500.0),
            (100_000.0, 100_000.0),
        ] {
            let Probability::Finite { value: cdf } =
                evaluate(Family::Poisson { lambda: lam }, Query::Cdf { x: k }).unwrap()
            else {
                panic!("expected finite cdf");
            };
            let Probability::Finite { value: sf } =
                evaluate(Family::Poisson { lambda: lam }, Query::Survival { x: k }).unwrap()
            else {
                panic!("expected finite sf");
            };
            assert!(
                (cdf + sf - 1.0).abs() < 1e-13,
                "lam={lam}, k={k}: {cdf}+{sf}"
            );
            assert!(cdf > 0.45 && cdf < 0.55, "lam={lam}, k={k}: cdf={cdf}");
        }
    }
}
