// Drive the editor's real selection and text-input path (also works across picture blocks).
export async function replaceNoteBody(body, text) {
  await body.press('Control+a'); await body.page().keyboard.insertText(text);
}

// Supply named clipboard images without disturbing the user's system clipboard.
export async function pasteNoteImages(body, png, ...names) {
  await body.focus();
  await body.evaluate((el, {base64,names}) => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0)), data = new DataTransfer();
    for (const name of names) data.items.add(new File([bytes], name, {type:'image/png'}));
    el.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true}));
  }, {base64:png.toString('base64'), names});
}
