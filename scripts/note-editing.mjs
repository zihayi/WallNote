// Drive the editor's real selection and text-input path (also works across picture blocks).
export async function replaceNoteBody(body, text) {
  await body.press('Control+a'); await body.page().keyboard.insertText(text);
}
