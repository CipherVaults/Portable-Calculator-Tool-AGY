//! Streaming Serde input for the closed operation schemas. JSON string and
//! number conversion stay in serde_json. All schemas share the container
//! reader and a payload-free error, because the ABI reports one schema error.
//! Object keys reach the derived visitor in source order, including duplicates.
use serde::de::value::MapAccessDeserializer;
use serde::de::{self, DeserializeSeed, IntoDeserializer, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer};
use std::borrow::Cow;
use std::fmt;

#[derive(Debug)]
pub(super) struct Error;
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Invalid JSON request")
    }
}
impl std::error::Error for Error {}
impl de::Error for Error {
    fn custom<T: fmt::Display>(_: T) -> Self {
        Self
    }
}
type Result<T> = std::result::Result<T, Error>;

pub(super) struct Reader<'de> {
    remaining: &'de str,
    depth: usize,
}
impl<'de> Reader<'de> {
    pub(super) fn new(text: &'de str) -> Self {
        Self {
            remaining: text,
            depth: 0,
        }
    }
    #[inline(never)]
    fn peek(&mut self) -> Option<u8> {
        self.remaining = self.remaining.trim_start_matches([' ', '\t', '\n', '\r']);
        self.remaining.as_bytes().first().copied()
    }
    pub(super) fn ended(&mut self) -> bool {
        self.peek().is_none()
    }
    #[inline(never)]
    fn take(&mut self, byte: u8) -> Result<()> {
        if self.peek() != Some(byte) {
            return Err(Error);
        }
        self.remaining = &self.remaining[1..];
        Ok(())
    }
    // StreamDeserializer's byte_offset identifies the next delimiter. Only
    // primitive types use this method; traversing containers stays linear.
    #[inline(never)]
    fn scalar<T: Deserialize<'de>>(&mut self) -> Result<T> {
        let mut stream = serde_json::Deserializer::from_str(self.remaining).into_iter::<T>();
        let value = stream.next().ok_or(Error)?.map_err(|_| Error)?;
        self.remaining = &self.remaining[stream.byte_offset()..];
        Ok(value)
    }
    #[inline(never)]
    fn open(&mut self, b: u8) -> Result<()> {
        if self.depth >= 127 {
            return Err(Error);
        }
        self.take(b)?;
        self.depth += 1;
        Ok(())
    }
    #[inline(never)]
    fn close(&mut self, b: u8) -> Result<()> {
        self.take(b)?;
        self.depth -= 1;
        Ok(())
    }
}

struct Entries<'a, 'de> {
    reader: &'a mut Reader<'de>,
    first: bool,
}

#[derive(Deserialize)]
struct Text<'a>(#[serde(borrow)] Cow<'a, str>);
impl Entries<'_, '_> {
    #[inline(never)]
    fn has_next(&mut self, end: u8) -> Result<bool> {
        if self.reader.peek() == Some(end) {
            return Ok(false);
        }
        if self.first {
            self.first = false;
        } else {
            self.reader.take(b',')?;
        }
        Ok(true)
    }
}
impl<'de> SeqAccess<'de> for Entries<'_, 'de> {
    type Error = Error;
    fn next_element_seed<S: DeserializeSeed<'de>>(&mut self, seed: S) -> Result<Option<S::Value>> {
        if self.has_next(b']')? {
            seed.deserialize(&mut *self.reader).map(Some)
        } else {
            Ok(None)
        }
    }
}
impl<'de> MapAccess<'de> for Entries<'_, 'de> {
    type Error = Error;
    fn next_key_seed<S: DeserializeSeed<'de>>(&mut self, seed: S) -> Result<Option<S::Value>> {
        if !self.has_next(b'}')? {
            return Ok(None);
        }
        let Text(key) = self.reader.scalar::<Text<'de>>()?;
        self.reader.take(b':')?;
        seed.deserialize(key.into_deserializer()).map(Some)
    }
    fn next_value_seed<S: DeserializeSeed<'de>>(&mut self, seed: S) -> Result<S::Value> {
        seed.deserialize(&mut *self.reader)
    }
}

/// The web engine is 32-bit WebAssembly, where Serde refuses a usize or
/// isize outside 32 bits. The desktop applies the same limit so both builds
/// accept and refuse the same requests with the same message. Serde's own
/// visitors for these types describe themselves as "usize" and "isize";
/// a test below fails if that ever changes.
fn expects(v: &dyn de::Expected, name: &str) -> bool {
    struct Same<'a>(&'a str, bool);
    impl fmt::Write for Same<'_> {
        fn write_str(&mut self, s: &str) -> fmt::Result {
            match self.0.strip_prefix(s) {
                Some(rest) => self.0 = rest,
                None => self.1 = false,
            }
            Ok(())
        }
    }
    let mut same = Same(name, true);
    let _ = fmt::write(&mut same, format_args!("{v}"));
    same.1 && same.0.is_empty()
}

impl<'de> Deserializer<'de> for &mut Reader<'de> {
    type Error = Error;
    fn deserialize_any<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        match self.peek() {
            Some(b'[') => self.deserialize_seq(v),
            Some(b'{') => self.deserialize_map(v),
            Some(b'"') => self.deserialize_string(v),
            Some(b't' | b'f') => self.deserialize_bool(v),
            Some(b'n') => self.deserialize_unit(v),
            Some(b'-' | b'0'..=b'9') => {
                let n: serde_json::Number = self.scalar()?;
                if let Some(i) = n.as_u64() {
                    if (i > u64::from(u32::MAX) && expects(&v, "usize"))
                        || (i > i32::MAX as u64 && expects(&v, "isize"))
                    {
                        return Err(Error);
                    }
                    v.visit_u64(i)
                } else if let Some(i) = n.as_i64() {
                    if i < i64::from(i32::MIN) && expects(&v, "isize") {
                        return Err(Error);
                    }
                    v.visit_i64(i)
                } else {
                    v.visit_f64(n.as_f64().ok_or(Error)?)
                }
            }
            _ => Err(Error),
        }
    }
    fn deserialize_bool<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_bool(self.scalar()?)
    }
    fn deserialize_f32<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_f32(self.scalar()?)
    }
    fn deserialize_f64<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_f64(self.scalar()?)
    }
    fn deserialize_i128<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_i128(self.scalar()?)
    }
    fn deserialize_u128<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_u128(self.scalar()?)
    }
    serde::forward_to_deserialize_any! {i8 i16 i32 i64 u8 u16 u32 u64 bytes byte_buf ignored_any}
    fn deserialize_str<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        match self.scalar::<Text<'de>>()?.0 {
            Cow::Borrowed(s) => v.visit_borrowed_str(s),
            Cow::Owned(s) => v.visit_string(s),
        }
    }
    fn deserialize_string<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        self.deserialize_str(v)
    }
    fn deserialize_char<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        v.visit_char(self.scalar()?)
    }
    fn deserialize_identifier<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        self.deserialize_str(v)
    }
    fn deserialize_option<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        if self.peek() == Some(b'n') {
            self.scalar::<()>()?;
            v.visit_none()
        } else {
            v.visit_some(self)
        }
    }
    fn deserialize_unit<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        self.scalar::<()>()?;
        v.visit_unit()
    }
    fn deserialize_unit_struct<V: Visitor<'de>>(self, _: &'static str, v: V) -> Result<V::Value> {
        self.deserialize_unit(v)
    }
    fn deserialize_newtype_struct<V: Visitor<'de>>(
        self,
        _: &'static str,
        v: V,
    ) -> Result<V::Value> {
        v.visit_newtype_struct(self)
    }
    fn deserialize_seq<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        self.open(b'[')?;
        let out = v.visit_seq(Entries {
            reader: self,
            first: true,
        })?;
        self.close(b']')?;
        Ok(out)
    }
    fn deserialize_tuple<V: Visitor<'de>>(self, _: usize, v: V) -> Result<V::Value> {
        self.deserialize_seq(v)
    }
    fn deserialize_tuple_struct<V: Visitor<'de>>(
        self,
        _: &'static str,
        _: usize,
        v: V,
    ) -> Result<V::Value> {
        self.deserialize_seq(v)
    }
    fn deserialize_map<V: Visitor<'de>>(self, v: V) -> Result<V::Value> {
        self.open(b'{')?;
        let out = v.visit_map(Entries {
            reader: self,
            first: true,
        })?;
        self.close(b'}')?;
        Ok(out)
    }
    fn deserialize_struct<V: Visitor<'de>>(
        self,
        _: &'static str,
        _: &'static [&'static str],
        v: V,
    ) -> Result<V::Value> {
        if self.peek() == Some(b'[') {
            self.deserialize_seq(v)
        } else {
            self.deserialize_map(v)
        }
    }
    fn deserialize_enum<V: Visitor<'de>>(
        self,
        _: &'static str,
        _: &'static [&'static str],
        v: V,
    ) -> Result<V::Value> {
        if self.peek() == Some(b'"') {
            return v.visit_enum(self.scalar::<Text<'de>>()?.0.into_deserializer());
        }
        self.open(b'{')?;
        let out = v.visit_enum(MapAccessDeserializer::new(Entries {
            reader: self,
            first: true,
        }))?;
        self.close(b'}')?;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, PartialEq, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Record {
        label: String,
        values: Vec<f64>,
        selected: Option<Choice>,
    }
    #[derive(Debug, PartialEq, Deserialize)]
    enum Choice {
        First,
        Sample(u32),
    }

    fn read<T: for<'de> Deserialize<'de>>(raw: &str) -> Result<T> {
        let mut reader = Reader::new(raw);
        let value = T::deserialize(&mut reader)?;
        if reader.ended() {
            Ok(value)
        } else {
            Err(Error)
        }
    }
    #[test]
    fn typed_replay_matches_the_json_reader_for_closed_schemas() {
        let cases = [
            r#"{"label":"\u0639\ud83d\ude42","values":[-0,1.0000000000000002,5e-324],"selected":{"Sample":3}}"#,
            r#"{"label":"a","values":[],"selected":"First"}"#,
            r#"["a",[],null]"#,
            r#"{"label":"a","values":[],"label":"b"}"#,
            r#"{"label":"a","values":[],"\u006cabel":"b"}"#,
            r#"{"label":"a","values":[],"extra":3}"#,
            r#"{"label":"a","values":[1,],"selected":null}"#,
            r#"{"label":"a","values":[01]}"#,
            r#"{"label":"a","values":[1e400]}"#,
            r#"{"label":"a","values":[1 2]}"#,
            r#"{"label":"a","values":[],"selected":{"Sample":3,"First":null}}"#,
            r#"{"label":"a","values":[],"selected":{"Sample":"3"}}"#,
            r#"{"label":"a","values":[],"selected":{"Sample":-0.5}}"#,
            r#"{"label":"a","values":[]}false"#,
            r#"{"label":"\ud800","values":[]}"#,
        ];
        for raw in cases {
            assert_eq!(
                read::<Record>(raw).ok(),
                serde_json::from_str::<Record>(raw).ok(),
                "{raw}"
            );
        }
    }
    #[test]
    fn pointer_sized_integers_keep_the_32_bit_web_limit() {
        assert_eq!(read::<usize>("4294967295").ok(), Some(4_294_967_295));
        assert!(read::<usize>("4294967296").is_err());
        assert!(read::<usize>("18446744073709551615").is_err());
        assert!(read::<Option<usize>>("4294967296").is_err());
        assert!(read::<Vec<usize>>("[1,4294967296]").is_err());
        assert_eq!(read::<isize>("2147483647").ok(), Some(2_147_483_647));
        assert_eq!(read::<isize>("-2147483648").ok(), Some(-2_147_483_648));
        assert!(read::<isize>("2147483648").is_err());
        assert!(read::<isize>("-2147483649").is_err());
        // Fixed-width fields keep their full range.
        assert_eq!(read::<u64>("4294967296").ok(), Some(4_294_967_296));
        assert_eq!(read::<i64>("-2147483649").ok(), Some(-2_147_483_649));
        assert_eq!(read::<f64>("4294967296").ok(), Some(4_294_967_296.0));
        assert_eq!(read::<u32>("4294967295").ok(), Some(u32::MAX));
    }
    #[test]
    fn nesting_limit_and_signed_zero_match_serde_json() {
        for depth in [1, 64, 126, 127, 128, 129] {
            let raw = format!("{}0{}", "[".repeat(depth), "]".repeat(depth));
            assert_eq!(
                read::<serde_json::Value>(&raw).is_ok(),
                serde_json::from_str::<serde_json::Value>(&raw).is_ok()
            );
        }
        for raw in [
            "-0",
            "-0.0",
            "5e-324",
            "9007199254740993",
            "1.7976931348623157e308",
        ] {
            assert_eq!(
                read::<f64>(raw).unwrap().to_bits(),
                serde_json::from_str::<f64>(raw).unwrap().to_bits()
            );
        }
    }
}
