import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CONTROL_NAMES = ("button", "input", "select", "textarea")
CONTROL_START = re.compile(r"<(" + "|".join(CONTROL_NAMES) + r")\b")


def production_control_tags():
    for path in sorted((ROOT / "src").rglob("*.tsx")):
        if path.name.endswith(".test.tsx"):
            continue

        source = path.read_text(encoding="utf-8")
        for match in CONTROL_START.finditer(source):
            index = match.start()
            cursor = match.end()
            brace_depth = 0
            quote = None
            while cursor < len(source):
                character = source[cursor]
                if quote:
                    if character == quote and source[cursor - 1] != "\\":
                        quote = None
                elif character in ('"', "'", "`"):
                    quote = character
                elif character == "{":
                    brace_depth += 1
                elif character == "}" and brace_depth:
                    brace_depth -= 1
                elif character == ">" and brace_depth == 0:
                    break
                cursor += 1

            line = source.count("\n", 0, index) + 1
            yield path.relative_to(ROOT), line, source, index, cursor


def has_explicit_name(tag):
    return "aria-label=" in tag or "aria-labelledby=" in tag


def is_intentionally_hidden_control(tag):
    return 'aria-hidden="true"' in tag and "tabIndex={-1}" in tag


def is_wrapped_by_label(source, index):
    return source.rfind("<label", 0, index) > source.rfind("</label>", 0, index)


def is_labeled_by_form_field_row(source, index, tag_end):
    component_start = source.rfind("<FormFieldRow", 0, index)
    component_close = source.rfind("</FormFieldRow>", 0, index)
    if component_start < 0 or component_start < component_close:
        return False

    component_end = source.find(">", component_start)
    component_props = source[component_start:component_end]
    component_id = re.search(r'\bcontrolId="([^"]+)"', component_props)
    control_id = re.search(r'\bid="([^"]+)"', source[index:tag_end])
    return bool(component_id and control_id and component_id.group(1) == control_id.group(1))


def is_referenced_by_label(source, index, tag_end):
    control_id = re.search(r'\bid\s*=\s*(?:"([^"]+)"|\'([^\']+)\'|\{([^}]+)\})', source[index:tag_end])
    if not control_id:
        return False

    control_value = next(value for value in control_id.groups() if value is not None).strip()
    for label in re.finditer(r"<label\b[^>]*>", source):
        label_for = re.search(r'\bhtmlFor\s*=\s*(?:"([^"]+)"|\'([^\']+)\'|\{([^}]+)\})', label.group())
        if label_for and next(value for value in label_for.groups() if value is not None).strip() == control_value:
            return True
    return False


def button_has_visible_name(source, tag_end):
    closing = source.find("</button", tag_end)
    if closing < 0:
        return False

    content = source[tag_end + 1 : closing]
    content = re.sub(r"\{\s*(?:false|null|undefined)?\s*\}", "", content)
    content = re.sub(r"<[^>]*>", "", content)
    return bool(content.strip()) or bool(re.search(r"\bt\s*\(", content))


class AccessibilityLabelTests(unittest.TestCase):
    def test_production_controls_have_accessible_names(self):
        unlabeled = [
            f"{path}:{line}: <{source[index:tag_end].split()[0][1:]}...>"
            for path, line, source, index, tag_end in production_control_tags()
            if not is_intentionally_hidden_control(source[index:tag_end])
            if not has_explicit_name(source[index:tag_end])
            and (
                source[index + 1 : index + 7] != "button"
                or not button_has_visible_name(source, tag_end)
            )
            and (
                source[index + 1 : index + 7] == "button"
                or not (
                    is_wrapped_by_label(source, index)
                    or is_referenced_by_label(source, index, tag_end)
                    or is_labeled_by_form_field_row(source, index, tag_end)
                )
            )
        ]
        self.assertEqual([], unlabeled, "Controls without an accessible name:\n" + "\n".join(unlabeled))


if __name__ == "__main__":
    unittest.main()
