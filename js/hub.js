// Shared hooks so the feature modules can call each other without import loops.
// app.js fills these in at startup.
export const hub = {
  renderAll: () => {},
  goTab: type => {},
  openPicker: (onPick, opts) => {},
  startFrom: (name, exercises) => {},
  captureMedia: opts => {},
  mediaThumbsHtml: filter => '',
  openMedia: id => {},
  U: () => 'lb',
  conv: (w, from) => w,
};
