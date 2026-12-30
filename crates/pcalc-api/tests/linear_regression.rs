//! The List Editor and Parameters run different public operations. A genuine
//! small intercept must survive, and a rounded mean must not move the data.
use pcalc_api::call;
use serde_json::{json, Value};

fn run(model: &str, x: &[f64], y: &[f64], at: f64, frequency: Option<&[u64]>) -> Value {
    let mut req = json!({"x":x, "y":y, "model":model, "forecastAt":at});
    let op = if model == "linear" {
        req["action"] = json!("regression");
        "calc.stats"
    } else {
        if let Some(freq) = frequency {
            req["frequency"] = json!(freq);
        }
        "stats.regression"
    };
    serde_json::from_str(&call(op, &req.to_string())).unwrap()
}

fn fit(model: &str, x: &[f64], y: &[f64], at: f64, frequency: Option<&[u64]>) -> Value {
    let response = run(model, x, y, at, frequency);
    assert_eq!(response["ok"], "true", "{response}");
    response["result"].clone()
}

fn coefficients(fit: &Value, model: &str) -> (f64, f64) {
    let c = &fit["coefficients"];
    let (a, b) = (c[0].as_f64().unwrap(), c[1].as_f64().unwrap());
    if model == "linearAxB" {
        (a, b)
    } else {
        (b, a)
    }
}

fn saved(fit: &Value, x: f64) -> f64 {
    let expression = fit["expression"].as_str().unwrap();
    let program = graph_core::compile(expression, graph_core::AngleUnit::Rad).unwrap();
    program.eval(x)
}

const MODELS: &[&str] = &["linear", "linearAxB", "linearABx"];

#[test]
fn a_line_over_many_scales_has_zero_residuals_at_every_input() {
    // Every value, the slope and the forecast are powers of two. The
    // powers overlap in the normal equations, but the line is exact.
    let x: Vec<_> = (-480..=480).step_by(7).map(|e| 2.0_f64.powi(e)).collect();
    let y: Vec<_> = x.iter().map(|x| -2. * x).collect();
    let w: Vec<_> = (0..x.len()).map(|i| (i % 113 + 1) as u64).collect();
    for &model in MODELS {
        let line = fit(model, &x, &y, x[0], Some(&w));
        assert_eq!(coefficients(&line, model), (-2., 0.));
        assert_eq!(line["forecast"], y[0]);
        assert_eq!(line["predictions"], json!(&y));
        assert_eq!(line["residuals"], json!(vec![0.; x.len()]));
    }
}

#[test]
fn cancelling_responses_leave_the_same_line_after_rotating_the_rows() {
    for &model in MODELS {
        for big in [1e16, 1e145] {
            // The pair at the same x adds no y or xy. For the first
            // series Σxy = 18, Σx = 4, Σy = 14, and Σx² = 6.
            for (mut x, mut y, m, b) in [
                ([1., 1., 2., 0.], [big, -big, 9., 5.], 2., 1.5),
                ([2., 2., 0., 1.], [big, -big, 3., 7.], -2., 5.),
                ([1., 2., 3., 4.], [big, -big, -big, big], 0., 0.),
            ] {
                for _ in 0..4 {
                    let result = fit(model, &x, &y, 0., Some(&[2; 4]));
                    assert_eq!(coefficients(&result, model), (m, b), "{model} {y:?}");
                    assert_eq!(result["forecast"], b);
                    let expected = x.map(|v| m * v + b);
                    assert_eq!(result["predictions"], json!(expected));
                    if model != "linear" {
                        assert_eq!(saved(&result, 0.), b);
                    }
                    x.rotate_left(1);
                    y.rotate_left(1);
                }
            }
        }
    }
}

#[test]
fn closely_spaced_weighted_inputs_keep_the_full_denominator() {
    let step = f64::EPSILON;
    for model in ["linearAxB", "linearABx"] {
        // In units of (x - 1) / step these three points lie on (x + 1)/2.
        let x = [1. + step, 1. + 3. * step, 1. + 7. * step];
        let line = fit(model, &x, &[1., 2., 4.], 1., Some(&[1, 2, 3]));
        assert_eq!(coefficients(&line, model).0, 0.5 / step);
        assert_eq!(line["forecast"], 0.5);
        assert_eq!(saved(&line, 1.), 0.5);
        assert_eq!(line["residuals"], json!([0., 0., 0.]));
    }
}

#[test]
fn a_distant_point_must_not_erase_the_intercept_or_its_own_residual() {
    // At (A,A), (0,4), (1,8) the intercept tends to (4 + 7)/2.
    // The first residual is -3/(2A) to leading order. Rounding
    // the slope or the prediction before subtraction would lose it.
    for &model in MODELS {
        let a = 1e40;
        let result = fit(model, &[a, 0., 1.], &[a, 4., 8.], 0., None);
        assert_eq!(coefficients(&result, model), (1., 5.5));
        assert_eq!(result["forecast"], 5.5);
        assert!((result["residuals"][0].as_f64().unwrap() * a + 1.5).abs() < 1e-14);
    }
}

#[test]
fn exact_dyadic_lines_keep_coefficients_residuals_and_forecasts() {
    for &model in MODELS {
        for x in [
            vec![1., 2., 3.],
            vec![3., 2., 1.],
            vec![-2., 0., 1., 2., 3.],
            vec![1e16, 1e16 + 2., 1e16 + 4.],
            vec![1e12 + 3., 1e12, 1e12 + 8., 1e12 + 7.],
        ] {
            for m in [2., -3.25, 0.5] {
                let y: Vec<_> = x.iter().map(|v| v * m).collect();
                // Multiplication by 3.25 need not itself be exact at 1e16.
                if x[0] >= 1e16 && m == -3.25 {
                    continue;
                }
                let fit = fit(model, &x, &y, 0., None);
                assert_eq!(coefficients(&fit, model), (m, 0.), "{model} {x:?}");
                assert_eq!(fit["forecast"], 0.);
                assert_eq!(fit["predictions"], json!(y));
                assert_eq!(fit["residuals"], json!(vec![0.; x.len()]));
                if model != "linear" {
                    assert_eq!(saved(&fit, 0.), 0.);
                    for (&p, &q) in x.iter().zip(&y) {
                        assert_eq!(saved(&fit, p), q);
                    }
                }
            }
        }
    }
}

#[test]
fn an_unrepresentable_mean_does_not_shift_a_forecast() {
    for &model in MODELS {
        let x = [1e16, 1e16 + 2.];
        let y = [7., 11.];
        let fit = fit(model, &x, &y, x[1], None);
        assert_eq!(coefficients(&fit, model), (2., -19_999_999_999_999_992.));
        assert_eq!(fit["predictions"], json!(y));
        assert_eq!(fit["forecast"], 11.);
        if model != "linear" {
            for (&p, &q) in x.iter().zip(&y) {
                assert_eq!(saved(&fit, p), q);
            }
        }
    }
}

#[test]
fn tiny_intercepts_and_a_one_ulp_departure_are_not_zeroed() {
    for &model in MODELS {
        let b = f64::EPSILON;
        let exact = fit(model, &[0., 0.25, 0.5], &[b, 0.5 + b, 1. + b], 0., None);
        assert_eq!(coefficients(&exact, model), (2., b), "{model}");
        assert_eq!(exact["forecast"], b);
        if model != "linear" {
            assert_eq!(saved(&exact, 0.), b);
        }
        // For x=1,2,3 and a positive +4ε change in only the last
        // observation, least squares gives m=2+2ε and b=−8ε/3.
        let line = fit(model, &[1., 2., 3.], &[2., 4., 6. + 4. * b], 0., None);
        let (m, c) = coefficients(&line, model);
        assert_eq!(m, 2. + 2. * b);
        assert!((c + 8. * b / 3.).abs() <= 4. * b * b, "{model}: {c}");
        assert_eq!(line["forecast"], c);
    }
}

#[test]
fn weighted_lines_respect_zero_frequency_and_replication() {
    for model in ["linearAxB", "linearABx"] {
        let line = fit(
            model,
            &[1., 2., 3., 4.],
            &[2., 4., 6., 43.],
            4.,
            Some(&[1, 2, 4, 0]),
        );
        assert_eq!(coefficients(&line, model), (2., 0.));
        assert_eq!(line["forecast"], 8.);
        assert_eq!(line["predictions"], json!([2., 4., 6., null]));
        assert_eq!(line["excludedRows"], json!([3]));
        let weighted = fit(model, &[3., 6., 10.], &[2., 8., 11.], 2., Some(&[1, 3, 2]));
        let repeated = fit(
            model,
            &[3., 6., 6., 6., 10., 10.],
            &[2., 8., 8., 8., 11., 11.],
            2.,
            None,
        );
        for key in ["forecast", "rSquaredOriginal"] {
            assert!(
                (weighted[key].as_f64().unwrap() - repeated[key].as_f64().unwrap()).abs() < 1e-13
            );
        }
        assert!((saved(&weighted, 2.) - weighted["forecast"].as_f64().unwrap()).abs() < 1e-13);
    }
}

#[test]
fn constant_inputs_and_constant_responses_stay_distinct() {
    for &model in MODELS {
        let invalid = run(model, &[5., 5., 5.], &[1., 2., 3.], 5., None);
        assert_eq!(invalid["error"]["code"], "domain_error");
        let constant = fit(model, &[1., 2., 3.], &[5., 5., 5.], 9., None);
        assert_eq!(coefficients(&constant, model), (0., 5.));
        assert!(constant["rSquared"].is_null());
        assert_eq!(constant["forecast"], 5.);
    }
}

#[test]
fn rounded_predictions_do_not_turn_a_near_constant_response_into_a_perfect_fit() {
    // Compare with [0,2,2] translated vertically by 10^16. At that offset a
    // rounded fitted value is identical to its observation, the residual is not.
    let y = [1e16, 1e16 + 2., 1e16 + 2.];
    for &model in MODELS {
        for x in [[1., 2., 3.], [3., 4., 5.], [-1., 0., 1.]] {
            let line = fit(model, &x, &y, x[2], None);
            assert_eq!(line["forecast"], y[2]);
            for (i, wanted) in [-1. / 3., 2. / 3., -1. / 3.].into_iter().enumerate() {
                let residual = line["residuals"][i].as_f64().unwrap();
                assert!(
                    (residual - wanted).abs() < 1e-15,
                    "{model} at {i}: {residual}"
                );
                if model != "linear" {
                    assert_eq!(saved(&line, x[i]), y[i]);
                }
            }
            for field in ["rSquared", "rSquaredOriginal"] {
                assert!((line[field].as_f64().unwrap() - 0.75).abs() < 1e-15);
            }
            if model != "linear" {
                assert!((line["mse"].as_f64().unwrap() - 2. / 3.).abs() < 1e-15);
            }
        }
    }
}

#[test]
fn small_scales_preserve_relative_accuracy_when_squared_errors_underflow() {
    for &model in MODELS {
        let x = [1., 2., 3.];
        let y = [1e-240, 2e-240, 8e-240];
        let line = fit(model, &x, &y, 4., None);
        // m = 7/2, b = -10/3, R² = 147/172, RMS = 5/(3 sqrt(2))
        let (m, c) = coefficients(&line, model);
        assert!((m / 1e-240 - 3.5).abs() < 1e-13);
        assert!((c / 1e-240 + 10. / 3.).abs() < 1e-13);
        for field in ["rSquared", "rSquaredOriginal"] {
            assert!((line[field].as_f64().unwrap() - 147. / 172.).abs() < 1e-14);
        }
        if model != "linear" {
            assert!(line["mse"].is_null());
            assert!(
                (line["residualRms"].as_f64().unwrap() / 1e-240
                    - 5. / (3. * std::f64::consts::SQRT_2))
                    .abs()
                    < 1e-13
            );
        }
    }
}

#[test]
fn do_not_report_a_perfect_fit_if_the_slope_cannot_be_encoded() {
    for &model in MODELS {
        // Either the entire slope or a visible portion of its significant
        // digits would be lost when converted to a binary64 coefficient.
        for scale in [1e-240, 1e-200] {
            let x = [1e120, 2e120, 3e120];
            let y = [scale, 2. * scale, 3. * scale];
            let response = run(model, &x, &y, x[2], None);
            assert_eq!(
                response["error"]["code"], "precision_loss",
                "{model} at {scale:e}"
            );
        }
        // A flat line and an exactly representable subnormal coefficient
        // are different from an unrepresentable nonzero slope.
        let x = [0., 2.0_f64.powi(128), 2.0_f64.powi(129)];
        let y = [0., 2.0_f64.powi(-946), 2.0_f64.powi(-945)];
        let line = fit(model, &x, &y, x[2], None);
        assert_eq!(coefficients(&line, model).0, f64::from_bits(1));
        assert_eq!(line["forecast"], y[2]);
    }
}

#[test]
fn large_units_do_not_require_squaring_the_raw_measurements() {
    for &model in MODELS {
        let x = [1e200, 2e200, 3e200];
        let line = fit(model, &x, &[1., 2., 3.], x[2], None);
        assert!((coefficients(&line, model).0 * 1e200 - 1.).abs() < 1e-14);
        assert!((line["forecast"].as_f64().unwrap() - 3.).abs() < 1e-14);
        let y = [1e200, 2e200, 1e200];
        let flat = fit(model, &[1., 2., 3.], &y, 2., None);
        assert_eq!(flat["rSquared"], 0.);
        if model != "linear" {
            assert!(flat["mse"].is_null());
            assert!(
                (flat["residualRms"].as_f64().unwrap() / 1e200 - std::f64::consts::SQRT_2 / 3.)
                    .abs()
                    < 1e-14
            );
        }
    }
}
