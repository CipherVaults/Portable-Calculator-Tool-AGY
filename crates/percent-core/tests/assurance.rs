#[test]
fn sa_ex_11_decimal_percentage_change() {
    let result = percent_core::calculate_percentage_change_decimal("150", "180").unwrap();
    assert_eq!(result.value_exact, "20");
}
