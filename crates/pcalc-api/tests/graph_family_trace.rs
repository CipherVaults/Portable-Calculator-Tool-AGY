use pcalc_api::call;
use serde_json::{json, Value};

fn probe(expr: &str, member: Option<usize>) -> Value {
    let mut req = json!({
        "functions":[
            {"id":"f1","expression":"{5,6}x"},
            {"id":"f2","expression":"2x","enabled":false},
            {"id":"f3","expression":expr},
            {"id":"f4","expression":"x+9"}
        ],
        "window":{"xMin":-2,"xMax":2,"yMin":-6,"yMax":6},
        "xs":[1.0], "trace":1.0, "selected":2
    });
    if let Some(i) = member {
        req["selectedMember"] = json!(i);
    }
    serde_json::from_str(&call("graph.explore", &req.to_string())).unwrap()
}

#[test]
fn trace_and_tangent_match_the_chosen_member_of_the_chosen_row() {
    for expr in ["Ax^2-1,[A=1,2,3]", "{1,2,3}x^2-{1,1,1}"] {
        for member in 0..3 {
            let response = probe(expr, Some(member));
            assert_eq!(response["ok"], "true", "{}", response["error"]);
            let result = &response["result"];
            assert_eq!(result["curves"][2 + member]["id"], "f3");
            assert_eq!(result["curves"][2 + member]["familyIndex"], member);
            assert_eq!(result["tracePoint"], json!([1.0, member as f64]));
            assert_eq!(
                result["tracePoint"][1],
                result["table"]["rows"][0]["values"][2 + member]
            );
            assert!((result["slope"].as_f64().unwrap() - 2.0 * (1 + member) as f64).abs() < 1e-8);
        }
    }
}

#[test]
fn the_default_is_still_the_first_member_but_invalid_choices_never_alias_it() {
    let response = probe("{3,4}x", None);
    assert_eq!(response["result"]["tracePoint"], json!([1.0, 3.0]));
    for (expr, index) in [("{3,4}x", 2), ("x+1", 1), ("{3,4}x", u32::MAX as usize)] {
        let error = probe(expr, Some(index));
        assert_eq!(error["ok"], "false");
        assert_eq!(
            error["error"]["code"], "domain_error",
            "{expr} {index} {error}"
        );
    }
}

#[test]
fn a_gap_in_one_member_does_not_borrow_a_coordinate_or_slope_from_a_neighbor() {
    let response = probe("1/(x-{0,1,2})", Some(1));
    assert_eq!(response["ok"], "true");
    let result = &response["result"];
    assert!(result["tracePoint"].is_null());
    assert!(result["slope"].is_null());
    assert_eq!(result["table"]["rows"][0]["values"][2], 1.0);
    assert!(result["table"]["rows"][0]["values"][3].is_null());
    assert_eq!(result["table"]["rows"][0]["values"][4], -1.0);
}
