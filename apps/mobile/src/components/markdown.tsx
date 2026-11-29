import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { useMarkdown, type MarkedStyles } from "react-native-marked";

import { color, font, radius, space } from "@/theme/tokens";

/**
 * Markdown, as the assistant writes it: headings, lists, tables, code, quotes, and
 * **bold**, *italic*, `code` and links inside a line. Rendered by react-native-marked
 * (GitHub-flavoured Markdown on `marked`), in the app's own fonts: with a custom font,
 * bold has to be its bold face, not a weight, or it does not show.
 *
 * Drawn as plain views, not the library's list component, so it sits inside the chat's
 * own scroll view. Copes with a reply still streaming in.
 *
 * `size="small"`: Nibo's working-out, smaller and muted.
 */
export function Markdown({ children, size = "body" }: { children: string; size?: "body" | "small" }) {
  const styles = size === "small" ? SMALL : BODY;
  const options = useMemo(() => ({ styles, theme: THEME }), [styles]);
  const elements = useMarkdown(children, options);
  return <View style={layout.root}>{elements}</View>;
}

const THEME = {
  colors: { text: color.foreground, link: color.primaryInk, code: color.muted, border: color.border },
};

function stylesFor(fontSize: number, lineHeight: number, ink: string): MarkedStyles {
  const text = { fontFamily: font.regular, fontSize, lineHeight, color: ink };
  return {
    text,
    paragraph: { paddingVertical: 2 },
    strong: { fontFamily: font.semibold, color: ink },
    em: { fontStyle: "italic" },
    strikethrough: { textDecorationLine: "line-through" },
    link: { fontFamily: font.medium, color: color.primaryInk, textDecorationLine: "underline" },
    h1: { ...text, fontFamily: font.bold, fontSize: fontSize + 5, lineHeight: lineHeight + 6, marginTop: 4 },
    h2: { ...text, fontFamily: font.bold, fontSize: fontSize + 3, lineHeight: lineHeight + 4, marginTop: 4 },
    h3: { ...text, fontFamily: font.semibold, fontSize: fontSize + 1, lineHeight: lineHeight + 2, marginTop: 2 },
    h4: { ...text, fontFamily: font.semibold },
    h5: { ...text, fontFamily: font.semibold },
    h6: { ...text, fontFamily: font.semibold },
    li: text,
    list: { paddingVertical: 2 },
    codespan: { fontFamily: font.mono, fontSize: fontSize - 1, backgroundColor: color.muted, color: ink },
    code: { backgroundColor: color.muted, borderRadius: radius.lg, padding: space[3], marginVertical: 4 },
    codeText: { fontFamily: font.mono, fontSize: fontSize - 1, lineHeight: lineHeight - 2, color: ink },
    blockquote: { borderLeftWidth: 3, borderLeftColor: color.border, paddingLeft: space[3], marginVertical: 4 },
    hr: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, marginVertical: space[2] },
    table: { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md, marginVertical: 4 },
    tableRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
    tableCell: { padding: 6 },
  };
}

const BODY = stylesFor(15, 22, color.foreground);
const SMALL = stylesFor(13, 19, color.mutedForeground);

const layout = StyleSheet.create({
  // Full width: a text measured for one width and drawn at another overflows its box.
  root: { alignSelf: "stretch", gap: 2 },
});
