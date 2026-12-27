//! Caller-owned named matrices and vectors. Each operation returns the next bank.
//! `bank.mat` maps names to rectangular arrays and `bank.vct` maps names to lists.
//! Cells are decimal strings or `[real, imaginary]` pairs. Pass `value` to store a
//! register, or `element`, `row` and (for matrices) `column` to edit it.
//! A named evaluation uses the first register in `name`, an algebra action in
//! `operation`, and an optional second register in `other`. A matrix or vector
//! result of the matching kind is saved in `Ans`; scalar results are returned directly.
use crate::algebra::{self, MatrixAction, MatrixOutput, MatrixRequest, Value, VectorRequest};
use crate::assurance::Assurance;
use crate::formula::{invalid, Result};
use calc_num::{AngleUnit, Dec};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Cell {
    Real(Dec),
    Complex([Dec; 2]),
}
impl Cell {
    fn pair(self) -> [Dec; 2] {
        match self {
            Self::Real(x) => [x, Dec::ZERO],
            Self::Complex(z) => z,
        }
    }
}
type Matrix = Vec<Vec<Cell>>;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Data {
    Matrix(Matrix),
    Vector(Vec<Cell>),
    Scalar(Cell),
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Bank {
    #[serde(default, alias = "matrices")]
    pub mat: BTreeMap<String, Matrix>,
    #[serde(default, alias = "vectors")]
    pub vct: BTreeMap<String, Vec<Cell>>,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Mat,
    Vct,
}
#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    Store,
    Recall,
    Delete,
    SetElement,
    RowSwap,
    RowScale,
    RowAdd,
    ToList,
    FromList,
    Eval,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub op: Op,
    pub kind: Kind,
    pub name: String,
    #[serde(default)]
    pub bank: Bank,
    #[serde(default, alias = "matrix", alias = "vector")]
    pub value: Option<Data>,
    #[serde(default)]
    pub element: Option<Cell>,
    #[serde(default)]
    pub list: Option<Vec<Cell>>,
    #[serde(default, alias = "index")]
    pub row: Option<usize>,
    #[serde(default, alias = "col")]
    pub column: Option<usize>,
    #[serde(default)]
    pub row_a: Option<usize>,
    #[serde(default)]
    pub row_b: Option<usize>,
    #[serde(default)]
    pub scalar: Option<Cell>,
    #[serde(default)]
    pub exponent: Option<i32>,
    #[serde(default)]
    pub size: Option<usize>,
    #[serde(default)]
    pub angle_unit: AngleUnit,
    /// Algebra action and optional second register of the same kind.
    #[serde(default)]
    pub operation: Option<String>,
    #[serde(default, alias = "rhs")]
    pub other: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    pub bank: Bank,
    pub value: Option<Data>,
    #[serde(flatten)]
    pub assurance: Assurance,
}

fn valid_name(s: &str) -> bool {
    s == "Ans" || s.len() == 1 && s.as_bytes()[0].is_ascii_uppercase()
}
fn valid_len(n: usize) -> bool {
    (1..=16).contains(&n)
}
fn valid_matrix(m: &Matrix) -> bool {
    valid_len(m.len())
        && m.first()
            .is_some_and(|r| valid_len(r.len()) && m.iter().all(|row| row.len() == r.len()))
}
const MAT_BUDGET: &str = "A matrix must be rectangular and fit the 16 by 16 cell budget.";
const VCT_BUDGET: &str = "A vector must fit the 1 to 16 component budget.";
impl Bank {
    fn validate(&self) -> Result<()> {
        if self
            .mat
            .keys()
            .chain(self.vct.keys())
            .any(|n| !valid_name(n))
        {
            return Err(invalid("Register names must be A through Z or Ans."));
        }
        if !self.mat.values().all(valid_matrix) {
            return Err(invalid(MAT_BUDGET));
        }
        if self.vct.values().any(|v| !valid_len(v.len())) {
            return Err(invalid(VCT_BUDGET));
        }
        Ok(())
    }
    fn get(&self, kind: Kind, name: &str) -> Result<Data> {
        match kind {
            Kind::Mat => self.mat.get(name).cloned().map(Data::Matrix),
            Kind::Vct => self.vct.get(name).cloned().map(Data::Vector),
        }
        .ok_or_else(|| invalid("The requested register is empty."))
    }
    fn store(&mut self, kind: Kind, name: &str, data: &Data) -> Result<()> {
        match (kind, data) {
            (Kind::Mat, Data::Matrix(m)) if valid_matrix(m) => {
                self.mat.insert(name.into(), m.clone());
            }
            (Kind::Vct, Data::Vector(v)) if valid_len(v.len()) => {
                self.vct.insert(name.into(), v.clone());
            }
            (Kind::Mat, _) => return Err(invalid(MAT_BUDGET)),
            (Kind::Vct, _) => return Err(invalid(VCT_BUDGET)),
        }
        Ok(())
    }
}

impl Data {
    fn for_kind(self, kind: Kind) -> Result<Self> {
        // The untagged input [[re,im], ...] has two meanings; the register kind
        // distinguishes a two-column real matrix from a vector of complex pairs.
        match (kind, self) {
            (Kind::Vct, Self::Matrix(rows)) => rows
                .into_iter()
                .map(|r| match r.as_slice() {
                    [Cell::Real(re), Cell::Real(im)] => Ok(Cell::Complex([*re, *im])),
                    _ => Err(invalid(
                        "A complex component needs a real and imaginary part.",
                    )),
                })
                .collect::<Result<_>>()
                .map(Self::Vector),
            (_, data) => Ok(data),
        }
    }
    fn set(&mut self, row: Option<usize>, column: Option<usize>, value: Cell) -> Result<()> {
        let i = row.ok_or_else(|| invalid("A zero-based index is required."))?;
        let cell = match self {
            Self::Matrix(m) => column.and_then(|j| m.get_mut(i)?.get_mut(j)),
            Self::Vector(v) => v.get_mut(i),
            _ => None,
        }
        .ok_or_else(|| invalid("Element index is outside the register."))?;
        *cell = value;
        Ok(())
    }
}

fn map_cells<T>(rows: Vec<Vec<T>>, cell: fn(T) -> Cell) -> Matrix {
    rows.into_iter()
        .map(|row| row.into_iter().map(cell).collect())
        .collect()
}
fn result_data(value: Value) -> Data {
    match value {
        Value::Number(x) => Data::Scalar(Cell::Real(x)),
        Value::Complex(z) => Data::Scalar(Cell::Complex(z)),
        Value::Vector(v) => Data::Vector(v.into_iter().map(Cell::Real).collect()),
        Value::Matrix(m) => Data::Matrix(map_cells(m, Cell::Real)),
        Value::ComplexMatrix(m) => Data::Matrix(map_cells(m, Cell::Complex)),
    }
}
type ComplexRows = Vec<Vec<[Dec; 2]>>;
fn matrix_operand(m: &Matrix) -> (Vec<Vec<Dec>>, Option<ComplexRows>) {
    if m.iter().flatten().any(|c| matches!(c, Cell::Complex(_))) {
        (
            vec![],
            Some(
                m.iter()
                    .map(|r| r.iter().map(|c| c.pair()).collect())
                    .collect(),
            ),
        )
    } else {
        (
            m.iter()
                .map(|r| r.iter().map(|c| c.pair()[0]).collect())
                .collect(),
            None,
        )
    }
}
fn eval_matrix(
    req: &Request,
    op: MatrixAction,
    a: &Matrix,
    b: Option<&Matrix>,
) -> Result<(Data, Assurance)> {
    let (a, a_complex) = matrix_operand(a);
    let (b, b_complex) = b.map_or((None, None), |m| {
        let (real, complex) = matrix_operand(m);
        (complex.is_none().then_some(real), complex)
    });
    let (scalar, scalar_complex) = match req.scalar {
        Some(Cell::Real(x)) => (Some(x), None),
        Some(Cell::Complex(z)) => (None, Some(z)),
        None => (None, None),
    };
    let out = algebra::matrix(MatrixRequest {
        action: op,
        a,
        b,
        a_complex,
        b_complex,
        scalar,
        scalar_complex,
        size: req.size,
        exponent: req.exponent,
        row_a: req.row_a,
        row_b: req.row_b,
    })?;
    Ok(match out {
        MatrixOutput::Scalar(r) => (result_data(r.value), r.assurance),
        // Mat Ans stores the same decimal projection as before.
        MatrixOutput::RationalInverse {
            value, assurance, ..
        } => (Data::Matrix(map_cells(value, Cell::Real)), assurance),
        MatrixOutput::Reduced {
            value,
            mut assurance,
            exact,
            ..
        } => {
            // A register stores the decimal projection, including rounded nonterminating quotients.
            if !exact.is_empty() {
                let same = exact
                    .iter()
                    .flatten()
                    .zip(value.iter().flatten())
                    .all(|(q, x)| {
                        let Some(f) = crate::fraction::Fraction::literal(&x.to_canonical_string())
                        else {
                            return false;
                        };
                        let (n, d) = q.split_once('/').unwrap_or((q, "1"));
                        n.parse() == Ok(f.num) && d.parse() == Ok(f.den)
                    });
                assurance.limitations =
                    vec!["Register cells hold decimal projections of the rational entries."];
                if !same {
                    assurance.arithmetic_tier = "decimal34";
                    assurance.exactness = "approximate";
                }
            }
            (Data::Matrix(map_cells(value, Cell::Real)), assurance)
        }
        MatrixOutput::ComplexReduced {
            value, assurance, ..
        } => (Data::Matrix(map_cells(value, Cell::Complex)), assurance),
        MatrixOutput::Eigen {
            eigenvalues,
            assurance,
            ..
        } => (
            Data::Vector(
                eigenvalues
                    .into_iter()
                    .map(|z| Cell::Complex([z.re, z.im]))
                    .collect(),
            ),
            assurance,
        ),
    })
}
fn action<'a, T: Deserialize<'a>>(op: &'a str) -> Result<T> {
    let name = serde::de::value::StrDeserializer::<serde::de::value::Error>::new(op);
    T::deserialize(name).map_err(|_| invalid("Unknown operation for this register kind."))
}
fn eval_vector(
    req: &Request,
    op: &str,
    a: &[Cell],
    b: Option<&Vec<Cell>>,
) -> Result<(Data, Assurance)> {
    let real = |v: &[Cell]| {
        v.iter()
            .map(|x| match x {
                Cell::Real(x) => Ok(*x),
                Cell::Complex(_) => Err(invalid("This vector operation requires real components.")),
            })
            .collect::<Result<Vec<_>>>()
    };
    let complex = a
        .iter()
        .chain(b.into_iter().flatten())
        .any(|x| matches!(x, Cell::Complex(_)))
        || matches!(req.scalar, Some(Cell::Complex(_)));
    if complex && matches!(op, "add" | "sub" | "scale") {
        let (v, assurance) = eval_matrix(
            req,
            action(op)?,
            &vec![a.to_vec()],
            b.map(|r| vec![r.clone()]).as_ref(),
        )?;
        if let Data::Matrix(mut m) = v {
            return Ok((
                Data::Vector(m.pop().ok_or_else(|| invalid("Expected a row vector."))?),
                assurance,
            ));
        }
    }
    let r = algebra::vector(VectorRequest {
        action: action(op)?,
        a: real(a)?,
        b: b.map(|v| real(v)).transpose()?,
        angle_unit: req.angle_unit,
        scalar: req.scalar.map(|x| x.pair()[0]),
    })?;
    Ok((result_data(r.value), r.assurance))
}
fn evaluate(req: &Request) -> Result<(Data, Assurance)> {
    let op = match req.op {
        Op::RowSwap => "rowSwap",
        Op::RowScale => "rowScale",
        Op::RowAdd => "rowAdd",
        _ => req
            .operation
            .as_deref()
            .ok_or_else(|| invalid("A register evaluation requires an algebra operation."))?,
    };
    let missing = || invalid("The operand register is empty.");
    match req.kind {
        Kind::Mat => {
            let empty = vec![];
            let a = if op == "identity" && req.size.is_some() {
                &empty
            } else {
                req.bank.mat.get(&req.name).ok_or_else(missing)?
            };
            let b = req
                .other
                .as_ref()
                .map(|n| req.bank.mat.get(n).ok_or_else(missing))
                .transpose()?;
            eval_matrix(req, action(op)?, a, b)
        }
        Kind::Vct => {
            let a = req.bank.vct.get(&req.name).ok_or_else(missing)?;
            let b = req
                .other
                .as_ref()
                .map(|n| req.bank.vct.get(n).ok_or_else(missing))
                .transpose()?;
            eval_vector(req, op, a, b)
        }
    }
}

pub fn apply(mut req: Request) -> Result<Output> {
    if !valid_name(&req.name) {
        return Err(invalid("Register names must be A through Z or Ans."));
    }
    req.bank.validate()?;
    let mut assurance = Assurance::exact(
        "register_transfer",
        "Named rectangular matrices and vectors with Decimal34 components.",
    );
    let mut destination = Some(req.name.as_str());
    let value = match req.op {
        Op::Store => Some(
            req.value
                .take()
                .ok_or_else(|| invalid("Store requires a value."))?
                .for_kind(req.kind)?,
        ),
        Op::Recall => {
            destination = None;
            Some(req.bank.get(req.kind, &req.name)?)
        }
        Op::Delete => {
            destination = None;
            match req.kind {
                Kind::Mat => {
                    req.bank.mat.remove(&req.name);
                }
                Kind::Vct => {
                    req.bank.vct.remove(&req.name);
                }
            };
            None
        }
        Op::SetElement => {
            let element = req
                .element
                .or(match req.value {
                    Some(Data::Scalar(x)) => Some(x),
                    Some(Data::Vector(ref v)) => match v.as_slice() {
                        [Cell::Real(re), Cell::Real(im)] => Some(Cell::Complex([*re, *im])),
                        _ => None,
                    },
                    _ => None,
                })
                .ok_or_else(|| invalid("SetElement requires a scalar or complex pair."))?;
            let mut data = req.bank.get(req.kind, &req.name)?;
            data.set(req.row, req.column, element)?;
            Some(data)
        }
        Op::ToList => {
            destination = None;
            Some(match req.bank.get(req.kind, &req.name)? {
                Data::Matrix(m) => Data::Vector(
                    m.iter()
                        .map(|r| {
                            r.get(req.column.unwrap_or(0))
                                .copied()
                                .ok_or_else(|| invalid("Column is outside the matrix."))
                        })
                        .collect::<Result<_>>()?,
                ),
                v => v,
            })
        }
        Op::FromList => {
            let v = req
                .list
                .take()
                .ok_or_else(|| invalid("FromList requires a list."))?;
            if !valid_len(v.len()) {
                return Err(invalid(VCT_BUDGET));
            }
            Some(match (req.kind, req.column) {
                (Kind::Vct, _) => Data::Vector(v),
                (Kind::Mat, Some(j)) if req.bank.mat.contains_key(&req.name) => {
                    let mut data = req.bank.get(req.kind, &req.name)?;
                    if !matches!(&data,Data::Matrix(m) if m.len()==v.len()) {
                        return Err(invalid("List length must equal the matrix height."));
                    }
                    for (i, x) in v.into_iter().enumerate() {
                        data.set(Some(i), Some(j), x)?;
                    }
                    data
                }
                (Kind::Mat, None | Some(0)) => {
                    Data::Matrix(v.into_iter().map(|x| vec![x]).collect())
                }
                _ => return Err(invalid("A new column matrix starts at column zero.")),
            })
        }
        Op::RowSwap | Op::RowAdd | Op::RowScale | Op::Eval => {
            let (data, meta) = evaluate(&req)?;
            assurance = meta;
            if req.op == Op::Eval {
                destination = match (req.kind, &data) {
                    (Kind::Mat, Data::Matrix(_)) | (Kind::Vct, Data::Vector(_)) => Some("Ans"),
                    _ => None,
                };
            }
            Some(data)
        }
    };
    if let (Some(name), Some(data)) = (destination, value.as_ref()) {
        req.bank.store(req.kind, name, data)?;
    }
    Ok(Output {
        bank: req.bank,
        value,
        assurance,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(bank: Bank, kind: Kind, name: &str, op: Op) -> Request {
        Request {
            bank,
            kind,
            op,
            name: name.into(),
            value: None,
            element: None,
            list: None,
            row: None,
            column: None,
            row_a: None,
            row_b: None,
            scalar: None,
            exponent: None,
            size: None,
            angle_unit: AngleUnit::Rad,
            operation: None,
            other: None,
        }
    }
    fn r(x: i64) -> Cell {
        Cell::Real(Dec::from_i64(x))
    }
    fn grid() -> Data {
        Data::Matrix(vec![vec![r(1), r(2)], vec![r(3), r(4)]])
    }
    fn store(bank: Bank, kind: Kind, name: &str, value: Data) -> Result<Bank> {
        let mut q = request(bank, kind, name, Op::Store);
        q.value = Some(value);
        Ok(apply(q)?.bank)
    }
    #[test]
    fn every_register_round_trips_with_separate_answer_banks() {
        let mut bank = Bank::default();
        let vector = Data::Vector(vec![Cell::Complex([Dec::ONE, Dec::TWO])]);
        for name in ('A'..='Z').map(|c| c.to_string()).chain(["Ans".to_owned()]) {
            bank = store(bank, Kind::Mat, &name, grid()).unwrap();
            bank = store(bank, Kind::Vct, &name, vector.clone()).unwrap();
        }
        for name in ('A'..='Z').map(|c| c.to_string()).chain(["Ans".to_owned()]) {
            for (k, expected) in [(Kind::Vct, vector.clone()), (Kind::Mat, grid())] {
                let out = apply(request(bank, k, &name, Op::Recall)).unwrap();
                assert_eq!(out.value, Some(expected));
                bank = out.bank;
            }
        }
        let mut q = request(bank, Kind::Vct, "Z", Op::Eval);
        q.operation = Some("scale".into());
        q.scalar = Some(r(2));
        let out = apply(q).unwrap();
        assert_eq!(
            out.bank.vct["Ans"],
            vec![Cell::Complex([Dec::TWO, Dec::from_i64(4)])]
        );
        assert_eq!(out.bank.mat["Ans"], out.bank.mat["A"]);
        bank = apply(request(out.bank, Kind::Mat, "A", Op::Delete))
            .unwrap()
            .bank;
        assert!(bank.vct.contains_key("A"));
        assert!(apply(request(bank, Kind::Mat, "A", Op::Recall)).is_err());
    }

    #[test]
    fn row_operations_and_list_conversions_follow_zero_based_indices() {
        let bank = store(Bank::default(), Kind::Mat, "A", grid()).unwrap();
        let mut q = request(bank, Kind::Mat, "A", Op::RowSwap);
        q.row_a = Some(0);
        q.row_b = Some(1);
        let mut q = request(apply(q).unwrap().bank, Kind::Mat, "A", Op::RowScale);
        q.row_a = Some(0);
        q.scalar = Some(r(2));
        let mut q = request(apply(q).unwrap().bank, Kind::Mat, "A", Op::RowAdd);
        q.row_a = Some(0);
        q.row_b = Some(1);
        q.scalar = Some(r(-1));
        let mut q = request(apply(q).unwrap().bank, Kind::Mat, "A", Op::SetElement);
        q.row = Some(1);
        q.column = Some(1);
        q.element = Some(r(10));
        let mut q = request(apply(q).unwrap().bank, Kind::Mat, "A", Op::ToList);
        q.column = Some(1);
        let out = apply(q).unwrap();
        assert_eq!(out.value, Some(Data::Vector(vec![r(6), r(10)])));
        let mut q = request(out.bank, Kind::Mat, "A", Op::FromList);
        q.column = Some(0);
        q.list = Some(vec![r(8), r(9)]);
        let out = apply(q).unwrap();
        assert_eq!(
            out.value,
            Some(Data::Matrix(vec![vec![r(8), r(6)], vec![r(9), r(10)]]))
        );
        let mut q = request(out.bank, Kind::Mat, "B", Op::FromList);
        q.list = Some(vec![r(1), r(-1)]);
        let mut q = request(apply(q).unwrap().bank, Kind::Mat, "A", Op::Eval);
        q.other = Some("B".into());
        q.operation = Some("mul".into());
        let out = apply(q).unwrap();
        assert_eq!(out.bank.mat["Ans"], vec![vec![r(2)], vec![r(-1)]]);
        assert!(out.assurance.condition_estimate.is_none());
    }
    #[test]
    fn reject_invalid_names_shapes_untrusted_bank_and_indices() {
        assert!(store(Bank::default(), Kind::Mat, "A1", grid()).is_err());
        for m in [
            vec![],
            vec![vec![r(0)]; 17],
            vec![vec![r(1); 17]],
            vec![vec![r(1)], vec![]],
        ] {
            assert!(store(Bank::default(), Kind::Mat, "A", Data::Matrix(m)).is_err());
        }
        let mut bank = Bank::default();
        bank.vct.insert("bad".into(), vec![]);
        assert!(apply(request(bank, Kind::Mat, "Z", Op::Delete)).is_err());
        let bank = store(
            Bank::default(),
            Kind::Vct,
            "A",
            Data::Vector(vec![r(0); 16]),
        )
        .unwrap();
        let mut q = request(bank, Kind::Vct, "A", Op::SetElement);
        q.row = Some(16);
        q.element = Some(r(7));
        assert!(apply(q).is_err());
    }
}
