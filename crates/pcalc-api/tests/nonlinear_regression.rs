//! Regressions must forecast in the same coordinates in which they were fit.
//! All decimal references below follow from short exact polynomials on a grid.
use pcalc_api::call;
use serde_json::{json, Value};

const BOTH: [&str; 2] = ["calc.stats", "stats.regression"];
const BIG: f64 = 1e16;

fn run(op: &str, model: &str, x: &[f64], y: &[f64], at: f64) -> Value {
    let mut req = json!({"model":model, "x":x, "y":y, "forecastAt":at});
    if op == "calc.stats" {
        req["action"] = json!("regression");
    } else if model == "exponential" {
        req["model"] = json!("exponentialE");
    }
    serde_json::from_str(&call(op, &req.to_string())).unwrap()
}

fn fit(op: &str, model: &str, x: &[f64], y: &[f64], at: f64) -> Value {
    let response = run(op, model, x, y, at);
    assert_eq!(response["ok"], "true", "{response}");
    response["result"].clone()
}

fn close(v: &Value, expected: f64) {
    let n = v.as_f64().unwrap();
    assert!((n - expected).abs() < 1e-12, "{n} != {expected}");
}

#[test]
fn quadratic_forecasts_and_saved_function_retain_the_unrounded_origin() {
    // x = base + 2t, y = 7 + t². At 1e16 + 3 the mean lies between floats.
    for op in BOTH {
        for base in [0., BIG] {
            let x = [base, base + 2., base + 4., base + 6.];
            let y = [7., 8., 11., 16.];
            let result = fit(op, "quadratic", &x, &y, x[3]);
            assert_eq!(result["forecast"], result["predictions"][3]);
            close(&result["forecast"], 16.);
            close(&result["rSquaredOriginal"], 1.);
            let curve = fit(op, "quadratic", &x, &y, base + 8.);
            close(&curve["forecast"], 23.);
            if op == "stats.regression" {
                let expression = result["expression"].as_str().unwrap();
                let f = graph_core::compile(expression, graph_core::AngleUnit::Rad).unwrap();
                assert!((f.eval(base + 8.) - 23.).abs() < 1e-12);
            }
            if base == 0. {
                // One operation publishes ascending powers and the other descending.
                let endpoints = if op == "calc.stats" {
                    (7., 0.25)
                } else {
                    (0.25, 7.)
                };
                close(&result["coefficients"][0], endpoints.0);
                close(&result["coefficients"][1], 0.);
                close(&result["coefficients"][2], endpoints.1);
            }
        }
    }
}

#[test]
fn exponential_forecast_at_observation_matches_its_prediction() {
    let x = [BIG, BIG + 2.];
    // Small positive exponent keeps exp(intercept) representable.
    let y = [1., 1.0000000000001];
    for op in BOTH {
        let result = fit(op, "exponential", &x, &y, x[1]);
        assert!(result["coefficients"][0].as_f64().unwrap() > 0.);
        assert_eq!(result["forecast"], result["predictions"][1]);
        assert!((result["forecast"].as_f64().unwrap() - y[1]).abs() < 1e-15);
    }
}

#[test]
fn perfect_quadratic_and_log_data_retain_large_vertical_shifts() {
    for op in BOTH {
        for (model, x, dy) in [
            ("quadratic", [1., 2., 3., 4.], [0., 2., 8., 18.]),
            ("logarithmic", [1., 2., 4., 8.], [0., 2., 4., 6.]),
        ] {
            let y = dy.map(|v| BIG + v);
            let result = fit(op, model, &x, &y, x[3]);
            assert_eq!(result["predictions"], json!(y));
            close(&result["rSquaredOriginal"], 1.);
            for r in result["residuals"].as_array().unwrap() {
                close(r, 0.);
            }
        }
    }
}

#[test]
fn noisy_data_keep_the_same_residuals_after_a_vertical_shift() {
    // For t = 0..3 the fitted curves are t² − 0.6t + 0.4 and
    // 2.4t − 0.6 with t = log2(x). SST = 36 in both cases.
    for op in BOTH {
        for (model, x, residuals, sse) in [
            ("quadratic", [1., 2., 3., 4.], [-0.4, 1.2, -1.2, 0.4], 3.2),
            ("logarithmic", [1., 2., 4., 8.], [0.6, 0.2, -2.2, 1.4], 7.2),
        ] {
            for offset in [0., BIG] {
                let y = [offset, offset + 2., offset + 2., offset + 8.];
                let result = fit(op, model, &x, &y, x[3]);
                close(&result["rSquaredOriginal"], 1. - sse / 36.);
                for (i, expected) in residuals.iter().enumerate() {
                    close(&result["residuals"][i], *expected);
                }
                if op == "stats.regression" {
                    close(&result["residualRms"], f64::sqrt(sse / 4.));
                    close(
                        &result["mse"],
                        if model == "quadratic" { sse } else { sse / 2. },
                    );
                }
            }
        }
    }
}

#[test]
fn zero_variance_response_has_no_r_squared_and_constant_predictor_is_rejected() {
    for op in BOTH {
        for model in ["quadratic", "logarithmic", "power", "exponential"] {
            let x = [1., 2., 3., 4.];
            let y = [3.; 4];
            let result = fit(op, model, &x, &y, x[3]);
            assert!(result["rSquaredOriginal"].is_null());
            assert!(result["rSquared"].is_null());
            close(&result["forecast"], 3.);
            assert_eq!(run(op, model, &y, &x, 3.)["ok"], "false");
        }
        assert_eq!(
            run(op, "quadratic", &[1., 1., 2., 2.], &[1., 2., 3., 4.], 2.)["ok"],
            "false"
        );
        assert_eq!(
            run(op, "power", &[1., 2., 3.], &[1., 4., 9.], 0.)["ok"],
            "false"
        );
    }
}

#[test]
fn changing_response_units_does_not_invent_a_perfect_fit() {
    for op in BOTH {
        for (model, x, sse) in [
            ("quadratic", [1., 2., 3., 4.], 3.2),
            ("logarithmic", [1., 2., 4., 8.], 7.2),
        ] {
            for scale in [1e-230, 1e-170, 1e160, 1e230] {
                let y = [0., 2. * scale, 2. * scale, 8. * scale];
                let result = fit(op, model, &x, &y, x[3]);
                close(&result["rSquaredOriginal"], 1. - sse / 36.);
                if op == "stats.regression" {
                    let rms = result["residualRms"].as_f64().unwrap();
                    assert!((rms / scale - f64::sqrt(sse / 4.)).abs() < 1e-12);
                    assert!(result["mse"].is_null());
                }
            }
        }
    }
}

#[test]
fn a_fitted_model_cannot_report_spurious_zero_coefficients_or_predictions() {
    for op in BOTH {
        for (model, x, y, at) in [
            ("exponential", vec![BIG, BIG + 2.], vec![1., 2.], BIG + 2.),
            ("power", vec![2., 2.000000000000001], vec![1., 2.], 2.),
            ("exponential", vec![0., 1.], vec![1., 2.], -2000.),
            (
                "quadratic",
                vec![1e100, 2e100, 3e100],
                vec![1e-150, 4e-150, 9e-150],
                2e100,
            ),
        ] {
            let failed = run(op, model, &x, &y, at);
            assert_eq!(failed["error"]["code"], "precision_loss", "{model} {op}");
        }
        let tiny = fit(op, "exponential", &[0., 1.], &[1., 2.], -1074.);
        assert_eq!(tiny["forecast"].as_f64(), Some(f64::from_bits(1)));
        let tiny = fit(
            op,
            "quadratic",
            &[1., 2., 3.],
            &[1e-310, 4e-310, 9e-310],
            2.,
        );
        let idx = if op == "calc.stats" { 2 } else { 0 };
        let leading = tiny["coefficients"][idx].as_f64().unwrap();
        assert!((leading / 1e-310 - 1.).abs() < 1e-11);
    }
    let failed = run(
        "stats.regression",
        "exponentialBase",
        &[0., 1.],
        &[1e300, 1e-300],
        1.,
    );
    assert_eq!(failed["error"]["code"], "precision_loss");
}

#[test]
fn regression_notes_describe_the_actual_transform_and_algorithm() {
    let x = &[1., 2., 3., 4., 5.];
    let y = &[1., 4., 9., 16., 25.];
    for op in BOTH {
        for (model, log_x, log_y) in [
            ("quadratic", false, false),
            ("logarithmic", true, false),
            ("exponential", false, true),
            ("power", true, true),
        ] {
            let result = fit(op, model, x, y, 3.);
            let notes = result["limitations"].as_array().unwrap();
            let text = result["limitations"].to_string();
            assert_eq!(text.contains("ln(x)"), log_x, "{op} {model} {text}");
            assert_eq!(text.contains("ln(y)"), log_y, "{op} {model} {text}");
            assert!(text.contains("extrapolate"), "{op} {model}");
            assert_eq!(notes.len(), 1 + usize::from(log_x) + usize::from(log_y));
            if op == "stats.regression" {
                assert_eq!(result["method"], "centered_scaled_weighted_qr");
            }
        }
    }
    for model in ["linearAxB", "linearABx"] {
        let result = fit("stats.regression", model, x, y, 3.);
        assert_eq!(result["method"], "centered_scaled_weighted_line");
    }
    let power = fit("stats.regression", "exponentialBase", x, y, 3.);
    assert!(power["limitations"].to_string().contains("ln(y)"));
}
