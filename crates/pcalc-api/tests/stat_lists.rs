//! Exercise the closed public operation, including ragged CSV and color movement.
use pcalc_api::call;
use serde_json::{json, Value};

fn query(input: Value) -> Value {
    serde_json::from_str(&call("stats.lists", &input.to_string())).unwrap()
}

#[test]
fn quoted_and_plain_headers_ragged_columns_and_signed_decimals_round_trip() {
    let data = "List 1: \"bad\"";
    assert_eq!(query(json!({"action":"import","csv":data}))["ok"], "false");
    let csv = "\"x,y\",\"a\"\"b\"\r\n-1.125,9\r\n+3e-12,\r\n#PCT-color,1,2,3\r\n";
    let imported = query(json!({"action":"import","csv":csv}))["result"]["lists"].clone();
    assert_eq!(
        imported[0],
        json!({"name":"x,y","values":["-1.125","+3e-12"],"colors":[0,3]})
    );
    let exported = query(json!({"action":"export","lists":imported}));
    let again = query(json!({"action":"import","csv":exported["result"]["csv"]}));
    assert_eq!(again["result"]["lists"], imported);
    for bad in [
        "1,2\n,3\n4,5",
        "1\n#PCT-color,0,1,1",
        "a\n=1+2",
        "a\n1\n#PCT-color,1,1,9",
    ] {
        assert_eq!(
            query(json!({"action":"import","csv":bad}))["ok"],
            "false",
            "{bad}"
        );
    }
}

#[test]
fn international_csv_accepts_semicolons_and_all_line_endings() {
    let csv = "Height;Weight\r1,25;2,5\r2;3,75\r";
    let imported = query(json!({"action":"import","csv":csv}));
    assert_eq!(imported["result"]["columns"], 2);
    let lists = &imported["result"]["lists"];
    assert_eq!(lists[0]["values"], json!(["1.25", "2"]));
    for (format, expected) in [("decimalComma", "1,25;2,5;"), ("semicolon", "1.25;2.5;")] {
        let out = query(json!({"action":"export","lists":lists,"format":format}));
        let text = out["result"]["csv"].as_str().unwrap();
        assert!(text.contains(expected));
        assert_eq!(
            query(json!({"action":"import","csv":text}))["result"]["lists"],
            *lists
        );
    }
}

#[test]
fn stable_decimal_keys_move_their_dependents_and_tags() {
    let csv = "1.000000000000000000000000000000001,10\n1,20\n1,30\n#PCT-color,2,3,2";
    let lists = query(json!({"action":"import","csv":csv}))["result"]["lists"].clone();
    let sorted = query(json!({"action":"sort","lists":lists,"ids":[1,2],"descending":false}));
    assert_eq!(
        sorted["result"]["lists"][1]["values"],
        json!(["20", "30", "10"])
    );
    assert_eq!(sorted["result"]["lists"][1]["colors"], json!([0, 2, 0]));
    for ids in [vec![1, 1], vec![1, 3], vec![0], vec![27], vec![]] {
        assert_eq!(
            query(json!({"action":"sort","lists":lists,"ids":ids,"descending":false}))["ok"],
            "false"
        );
    }
}
