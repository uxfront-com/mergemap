/// The placeholder the engine replaces. It proves the gate runs a crate's tests.
pub fn version() -> u32 {
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_zero() {
        assert_eq!(version(), 0);
    }
}
