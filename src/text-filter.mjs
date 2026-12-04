// Scope a drawing policy to one synchronous pass, including nested raster work.
export function withTextFilter(context, allow, draw) {
  if (!allow) return draw();
  const original = {};
  for (const key of ["fillText", "strokeText"]) {
    original[key] = { own: Object.hasOwn(context, key), value: context[key] };
    context[key] = function (text, ...args) {
      if (allow(String(text)))
        return original[key].value.call(this, text, ...args);
    };
  }
  try {
    return draw();
  } finally {
    for (const key of ["fillText", "strokeText"])
      if (original[key].own) context[key] = original[key].value;
      else delete context[key];
  }
}
