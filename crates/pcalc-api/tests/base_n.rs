// Signed handheld arithmetic and Programmer wraparound share the same word engine.
use pcalc_api::call;
use serde_json::{json, Value};

fn evaluate(width: &str, keys: Vec<Value>, checked: bool) -> Value {
    let mut seq = vec![json!({"set_width":{"width":width}})];
    seq.extend(keys);
    let mut req = json!({"keys":seq});
    if checked {
        req["checkedSigned"] = json!(true);
    }
    serde_json::from_str(&call("prog.eval", &req.to_string())).unwrap()
}

fn dec(x: i128) -> Value {
    json!({"set_value":{"radix":"dec","value":x.to_string()}})
}
fn hex(x: &str) -> Value {
    json!({"set_value":{"radix":"hex","value":x}})
}

#[test]
fn base_n_rejects_out_of_range_input_and_intermediate_overflow() {
    for (name, bits) in [("byte", 8), ("word", 16), ("dword", 32), ("qword", 64)] {
        let half = 1_i128 << (bits - 1);
        for keys in [
            vec![dec(half)],
            vec![dec(-half - 1)],
            vec![dec(-half), json!("negate")],
            vec![dec(half - 1), json!("add"), dec(1), json!("equals")],
            vec![dec(-half), json!("sub"), dec(1), json!("equals")],
            vec![dec(-half), json!("div"), dec(-1), json!("equals")],
            vec![dec(-half), json!("mul"), dec(-half), json!("equals")],
            vec![
                dec(half - 1),
                json!("add"),
                dec(1),
                json!("sub"),
                dec(1),
                json!("equals"),
            ],
            vec![
                dec(half - 2),
                json!("add"),
                dec(1),
                json!("equals"),
                json!("equals"),
            ],
        ] {
            let value = evaluate(name, keys, true);
            assert_eq!(value["error"]["code"], "overflow", "{name}: {value}");
        }
        let wrap = evaluate(
            name,
            vec![dec(half - 1), json!("add"), dec(1), json!("equals")],
            false,
        );
        assert_eq!(wrap["result"]["readouts"]["decSigned"], (-half).to_string());
        let signed = evaluate(
            name,
            vec![
                hex(&format!("{:X}", 2 * half - 1)),
                json!("add"),
                dec(1),
                json!("equals"),
            ],
            true,
        );
        assert_eq!(signed["result"]["readouts"]["decSigned"], "0");
        let third = evaluate(
            name,
            vec![dec(-half), json!("div"), dec(3), json!("equals")],
            true,
        );
        assert_eq!(
            third["result"]["readouts"]["decSigned"],
            (-half / 3).to_string()
        );
    }
}

#[test]
fn invalid_input_is_never_silently_shortened() {
    for (keys, expected) in [
        (vec![json!("1"), json!("2"), json!("8")], "overflow"),
        (vec![json!("1"), json!("f")], "invalid_number"),
        (
            vec![dec(9), json!("div"), dec(0), json!("equals"), json!("1")],
            "divide_by_zero",
        ),
    ] {
        assert_eq!(evaluate("byte", keys, true)["error"]["code"], expected);
    }
}
