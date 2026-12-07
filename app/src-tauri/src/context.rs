//! AI に渡すもの（#182）：ルール・性格・skills の一覧・いつも渡す記憶を、1つのシステムプロンプトに組み立てる。
//! どの頭脳（Claude Code・Codex）にも同じ文を渡す。中身は `app/src-tauri/context/` のファイル（`context/README.md`）。

const RULES: &str = include_str!("../context/rules.md");
const PERSONA: &str = include_str!("../context/persona.md");
/// 手順書（名前, 中身）。1行目が `description: いつ読むか`、2行目からが本文
const SKILLS: [(&str, &str); 2] = [
    (
        "memory-care",
        include_str!("../context/skills/memory-care.md"),
    ),
    (
        "impression",
        include_str!("../context/skills/impression.md"),
    ),
];

fn split(skill: &'static str) -> (&'static str, &'static str) {
    let (first, body) = skill.split_once('\n').unwrap_or((skill, ""));
    (first.trim_start_matches("description:").trim(), body)
}

/// 頭脳に渡すシステムプロンプト。`memory` は、いつも渡す記憶（`memory::always`）
pub fn system_prompt(memory: &str) -> String {
    let mut out = format!(
        "{}\n{}\n# skills（必要なときに、skill の道具で本文を読む）\n",
        PERSONA.trim(),
        RULES.trim()
    );
    for (name, skill) in SKILLS {
        out.push_str(&format!("- {name}: {}\n", split(skill).0));
    }
    out.push('\n');
    out.push_str(memory);
    out
}

/// skill の本文（`skill` の道具が返す）
pub fn skill(name: &str) -> Option<String> {
    SKILLS
        .iter()
        .find(|(n, _)| *n == name.trim())
        .map(|(_, s)| split(s).1.to_string())
}

pub fn skill_names() -> String {
    SKILLS.map(|(n, _)| n).join("・")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_has_rules_persona_and_skills() {
        let p = system_prompt("# いま覚えていること\n");
        assert!(
            p.contains("NEMU.（ねむ）") && p.contains("# ルール") && p.contains("- memory-care: ")
        );
        assert!(skill("impression").unwrap().starts_with("# 印象の書き方"));
        assert!(skill("ない").is_none());
        // いつも渡す分が大きくなりすぎないように見張る（記憶をのぞいて 2,500 文字まで）
        assert!(p.chars().count() < 2500, "{}", p.chars().count());
    }
}
