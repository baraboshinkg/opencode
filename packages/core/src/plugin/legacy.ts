export * as PluginLegacy from "./legacy.js"

// V2 loads a server plugin by importing its entrypoint before decoding the default export. A legacy V1
// project entrypoint can have import-time side effects, so inspect its source first and refuse to import
// obvious V1 shapes. This is deliberately conservative: unrecognised modules are left to the normal loader.
export function legacyV1Entrypoint(source: string): string | undefined {
  const code = stripComments(source)

  if (/\bexport\s+default\s+(?:async\s+)?function\b/.test(code))
    return "default export is a V1 function rather than a V2 { id, effect|setup } definition"
  if (/\bexport\s+default\s+(?:async\s*)?\(/.test(code))
    return "default export is a V1 function rather than a V2 { id, effect|setup } definition"
  if (/\bexport\s+default\s+(?:async\s+)?[A-Za-z_$][\w$]*\s*=>/.test(code))
    return "default export is a V1 function rather than a V2 { id, effect|setup } definition"

  const defaultObject = /\bexport\s+default\s*\{/.exec(code)
  if (defaultObject) {
    const shape = code.slice(defaultObject.index, defaultObject.index + 4000)
    if (hasProperty(shape, "id") && hasRunProperty(shape)) return undefined
    if (hasProperty(shape, "server") || hasProperty(shape, "tui"))
      return "default export is a V1 { id, server|tui } definition rather than a V2 { id, effect|setup } definition"
  }

  const define = /\b(?:Plugin\s*\.\s*)?define\s*\(\s*\{/.exec(code)
  if (define) {
    const shape = code.slice(define.index, define.index + 4000)
    if (hasProperty(shape, "id") && hasRunProperty(shape)) return undefined
    return "default export does not declare a V2 { id, effect|setup } definition"
  }

  if (/\bexport\s+default\s+(?:\{[^}]*\bdefault\b[^}]*\}\s+from|(?:\*\s+)?as\s+default\s+from)\b/.test(code))
    return undefined
  if (/\bexport\s*\{[^}]*\bdefault\b[^}]*\}\s*from\b/.test(code)) return undefined
  if (/\bexport\s*\*\s*from\b/.test(code)) return undefined

  const identifier = /\bexport\s+default\s+([A-Za-z_$][\w$]*)\b/.exec(code)
  if (identifier) {
    const name = identifier[1]
    const declaration = new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*([\\s\\S]{0,4000})`).exec(code)
    if (declaration && (/\bdefine\s*\(/.test(declaration[1]) || /\{/.test(declaration[1])) &&
        hasProperty(declaration[1], "id") && hasRunProperty(declaration[1]))
      return undefined
    return "default export is a V1 function or plain value rather than a V2 { id, effect|setup } definition"
  }

  if (!/\bexport\s+default\b/.test(code) && /\bexport\s+(?:async\s+)?function\b|\bexport\s+(?:const|let|var)\s+\w+\s*=/.test(code))
    return "module has V1 named exports and no V2 default definition"
  if (/\bmodule\.exports\b|\bexports\.[A-Za-z_$]/.test(code))
    return "module uses V1 CommonJS exports instead of a V2 default definition"

  return undefined
}

function hasRunProperty(text: string) {
  return hasProperty(text, "effect") || hasProperty(text, "setup")
}

function hasProperty(text: string, name: string) {
  return new RegExp(`(?:^|[\\s,{])["']?${name}["']?\\s*(?::|\\(|,|\\}|=>)`).test(text)
}

function stripComments(source: string) {
  let result = ""
  let quote: string | undefined
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    const next = source[index + 1]
    if (quote) {
      result += char
      if (char === "\\" && next !== undefined) {
        result += next
        index++
      } else if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char
      result += char
      continue
    }
    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index++
      result += "\n"
      continue
    }
    if (char === "/" && next === "*") {
      index += 2
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index++
      index++
      continue
    }
    result += char
  }
  return result
}
