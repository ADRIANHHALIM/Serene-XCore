//! Text in the two standard sans-serif fonts every PDF reader has (Helvetica, shown as
//! Arial where that is installed): real widths, the Latin alphabet with the signs a
//! clinical report needs, and line breaking.

/// Advance widths of the characters 32..=126, in thousandths of the font size.
#[rustfmt::skip]
const REGULAR: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
    556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
#[rustfmt::skip]
const BOLD: [u16; 95] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611,
    611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/// Signs without a place in the font's alphabet, written the way they are in Indonesian print.
pub fn plain(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        match c {
            '≈' => out.push('±'),
            '≥' => out.push_str(">="),
            '≤' => out.push_str("<="),
            '−' | '‐' | '‑' => out.push('-'),
            '→' => out.push_str("->"),
            '\t' | '\r' | '\u{a0}' | '\u{202f}' | '\u{2009}' => out.push(' '),
            '\u{200b}' | '\u{feff}' => {}
            c => out.push(c),
        }
    }
    out
}

/// The byte of a character in WinAnsiEncoding, which is Latin-1 plus typographic signs.
fn byte_of(c: char) -> u8 {
    match c {
        ' '..='~' | '\u{a1}'..='\u{ff}' => c as u32 as u8,
        '€' => 0x80,
        '…' => 0x85,
        '‘' => 0x91,
        '’' => 0x92,
        '“' => 0x93,
        '”' => 0x94,
        '•' => 0x95,
        '–' => 0x96,
        '—' => 0x97,
        '\n' => b' ',
        _ => b'?',
    }
}

pub fn encode(text: &str) -> Vec<u8> {
    plain(text).chars().map(byte_of).collect()
}

fn advance(c: char, bold: bool) -> u16 {
    let table = if bold { &BOLD } else { &REGULAR };
    match c {
        ' '..='~' => table[c as usize - 32],
        '°' => 400,
        '²' | '³' | '¹' | '‘' | '’' => 333,
        '·' => 278,
        '•' => 350,
        '×' | '±' => 584,
        'Ø' => 778,
        '—' | '…' => 1000,
        'À'..='Ý' => 700,
        _ => 556,
    }
}

pub fn width(text: &str, size: f32, bold: bool) -> f32 {
    let units: u32 = plain(text)
        .chars()
        .map(|c| u32::from(advance(c, bold)))
        .sum();
    units as f32 * size / 1000.0
}

/// Breaks text into lines no wider than `max_width_pt`. A word that is wider by itself is
/// split, so that nothing ever runs out of its column.
pub fn wrap_text_to_width(
    text: &str,
    max_width_pt: f32,
    font_size: f32,
    bold: bool,
) -> Vec<String> {
    let most = max_width_pt.max(font_size * 2.0);
    let fits = |line: &str| width(line, font_size, bold) <= most;
    let mut lines = Vec::new();
    for paragraph in plain(text).lines() {
        let mut line = String::new();
        for word in paragraph.split_whitespace() {
            let longer = if line.is_empty() {
                word.to_string()
            } else {
                format!("{line} {word}")
            };
            if fits(&longer) {
                line = longer;
                continue;
            }
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
            }
            for c in word.chars() {
                line.push(c);
                if !fits(&line) {
                    line.pop();
                    lines.push(std::mem::replace(&mut line, c.to_string()));
                }
            }
        }
        if !line.is_empty() || !lines.is_empty() {
            lines.push(line);
        }
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_of_a_clinical_report_survive() {
        assert_eq!(
            encode("Ø4,1 × 10 mm, 45°, 52 mm²"),
            b"\xd84,1 \xd7 10 mm, 45\xb0, 52 mm\xb2"
        );
        assert_eq!(encode("≈ 11,0"), b"\xb1 11,0");
        assert_eq!(encode("≥ 2 – 3"), b">= 2 \x96 3");
    }

    #[test]
    fn no_line_is_wider_than_its_column() {
        let text = "Tulang pendukung sisi lidah rendah pada gigi 1.2.392.200036.9133.3.1.127919.4.20240117102857379 dan sekitarnya.";
        for line in wrap_text_to_width(text, 120.0, 11.0, false) {
            assert!(width(&line, 11.0, false) <= 120.0, "{line}");
        }
    }

    #[test]
    fn paragraphs_stay_apart() {
        assert_eq!(
            wrap_text_to_width("satu\n\ndua\n", 200.0, 11.0, false),
            ["satu", "", "dua"]
        );
    }
}
