use crate::ooxml;

pub(super) fn ordered_ooxml_blocks(xml: &str, tag: &str) -> Vec<(usize, String)> {
    let mut cursor = 0;
    ooxml::blocks(xml, tag)
        .into_iter()
        .filter_map(|block| {
            let offset = xml[cursor..].find(&block)? + cursor;
            cursor = offset + block.len();
            Some((offset, block))
        })
        .collect()
}
