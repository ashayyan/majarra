// @ts-check
// P0-F2 lint rules (TASKS.md): every user-visible string comes from ar.json / en.json,
// and layout never names a physical side, so RTL and LTR both work (BRAND.md §7).

/** Text attributes a user hears or sees. Non-visible ones (lang, dir, data-*, className) are fine. */
const TEXT_ATTRS = new Set([
  'aria-label',
  'aria-description',
  'aria-roledescription',
  'aria-placeholder',
  'aria-valuetext',
  'title',
  'alt',
  'placeholder',
  'label',
]);

/** Only text with a letter in it is copy; numbers and punctuation are not. */
const HAS_LETTER = /\p{L}/u;

/** Physical Tailwind-style utilities, with optional variants (md:, hover:) and negative prefix. */
const PHYSICAL_CLASS =
  /(?:^|\s)(?:[\w-]+:)*-?(?:m[lr]|p[lr]|left|right|border-[lr]|rounded-(?:[lr]|[tb][lr])|scroll-[mp][lr])(?:-|\s|$)|(?:^|\s)(?:[\w-]+:)*(?:text|float|clear)-(?:left|right)(?:\s|$)/;

/** Physical inline style keys; use marginInlineStart, insetInlineEnd and friends. */
const PHYSICAL_STYLE = new Set([
  'marginLeft',
  'marginRight',
  'paddingLeft',
  'paddingRight',
  'borderLeft',
  'borderRight',
  'borderLeftWidth',
  'borderRightWidth',
  'left',
  'right',
]);

/** Inline style keys whose value can name a side: textAlign: 'left' and friends. */
const PHYSICAL_VALUE_KEYS = new Set(['textAlign', 'float', 'clear']);

/** @param {any} node */
function isStringLike(node) {
  return (node?.type === 'Literal' && typeof node.value === 'string') || node?.type === 'TemplateLiteral';
}

/**
 * The string literals an expression can render: itself, or either branch of a
 * conditional, or the value side of && / || / ??. Translated calls like t('x') are not strings.
 * @param {any} node
 * @returns {any[]}
 */
function renderedStrings(node) {
  if (!node) return [];
  if (isStringLike(node)) return [node];
  if (node.type === 'ConditionalExpression') return [...renderedStrings(node.consequent), ...renderedStrings(node.alternate)];
  if (node.type === 'LogicalExpression') {
    return node.operator === '&&' ? renderedStrings(node.right) : [...renderedStrings(node.left), ...renderedStrings(node.right)];
  }
  return [];
}

/** @param {any} node */
function stringText(node) {
  if (node.type === 'Literal') return String(node.value);
  return node.quasis.map((/** @type {any} */ q) => q.value.cooked ?? '').join(' ');
}

/**
 * Collect string pieces that can end up in a className, including clsx('ml-2') calls and
 * local constants (`const side = 'mr-4'`). Strings that only decide which class to use
 * (a conditional's test, comparison operands, the left side of &&) are not classes.
 * @param {any} node
 * @param {any[]} out
 * @param {any} scope
 * @param {Set<any>} [seen]
 */
function collectStrings(node, out, scope, seen = new Set()) {
  if (!node || typeof node.type !== 'string' || seen.has(node)) return out;
  seen.add(node);
  switch (node.type) {
    case 'Literal':
      if (typeof node.value === 'string') out.push(node);
      return out;
    case 'TemplateElement':
      out.push(node);
      return out;
    case 'BinaryExpression':
      // `'ml-2 ' + extra` supplies class text; comparisons only pick one.
      if (node.operator !== '+') return out;
      collectStrings(node.left, out, scope, seen);
      return collectStrings(node.right, out, scope, seen);
    case 'ConditionalExpression':
      collectStrings(node.consequent, out, scope, seen);
      return collectStrings(node.alternate, out, scope, seen);
    case 'LogicalExpression':
      if (node.operator !== '&&') collectStrings(node.left, out, scope, seen);
      return collectStrings(node.right, out, scope, seen);
    case 'Identifier': {
      const found = resolveConstInit(node, scope);
      // Names inside the initializer resolve where it was written, not at the JSX.
      if (found) collectStrings(found.init, out, found.scope, seen);
      return out;
    }
    case 'MemberExpression':
      // An inline lookup (`['text-start', 'text-left'][i]`) can return any of its values;
      // the key and any other object read are not class text.
      if (node.object.type === 'ArrayExpression') return collectStrings(node.object, out, scope, seen);
      if (node.object.type === 'ObjectExpression') {
        for (const prop of node.object.properties) {
          if (prop.type === 'Property') collectStrings(prop.value, out, scope, seen);
        }
      }
      return out;
    default:
      break;
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const child = node[key];
    if (Array.isArray(child)) child.forEach((c) => collectStrings(c, out, scope, seen));
    else if (child && typeof child === 'object' && typeof child.type === 'string') collectStrings(child, out, scope, seen);
  }
  return out;
}

/**
 * The initializer of a plain `const name = ...` the identifier refers to, with the scope it
 * was written in. Destructured constants are skipped: their initializer holds values the
 * name never gets.
 * @param {any} id
 * @param {any} scope
 * @returns {{ init: any, scope: any } | null}
 */
function resolveConstInit(id, scope) {
  for (let s = scope; s; s = s.upper) {
    const variable = s.set?.get(id.name);
    if (!variable) continue;
    const def = variable.defs[0];
    if (def?.type === 'Variable' && def.parent?.kind === 'const' && def.node.id.type === 'Identifier' && def.node.init) {
      return { init: def.node.init, scope: variable.scope };
    }
    return null;
  }
  return null;
}

/** @type {import('eslint').Rule.RuleModule} */
const noInlineStrings = {
  meta: {
    type: 'problem',
    docs: { description: 'User-visible text must come from ar.json / en.json via t().' },
    messages: { inline: 'Inline user-visible text. Add it to ar.json and en.json and use t().' },
    schema: [],
  },
  create(context) {
    return {
      /** @param {any} node */
      JSXText(node) {
        if (HAS_LETTER.test(node.value)) context.report({ node, messageId: 'inline' });
      },
      /** @param {any} node */
      JSXExpressionContainer(node) {
        const parent = node.parent?.type;
        if (parent !== 'JSXElement' && parent !== 'JSXFragment') return;
        for (const str of renderedStrings(node.expression)) {
          if (HAS_LETTER.test(stringText(str))) context.report({ node: str, messageId: 'inline' });
        }
      },
      /** @param {any} node */
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || !TEXT_ATTRS.has(node.name.name)) return;
        const value = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
        for (const str of renderedStrings(value)) {
          if (HAS_LETTER.test(stringText(str))) context.report({ node: str, messageId: 'inline' });
        }
      },
    };
  },
};

/** @type {import('eslint').Rule.RuleModule} */
const noPhysicalDirection = {
  meta: {
    type: 'problem',
    docs: { description: 'Use logical sides (ms-, pe-, start-, text-start, marginInlineStart) so RTL works.' },
    messages: {
      cls: 'Physical class "{{found}}". Use the logical one (ms-/me-, ps-/pe-, start-/end-, text-start/text-end).',
      style: 'Physical style "{{found}}". Use the logical one (marginInlineStart, insetInlineEnd, ...).',
    },
    schema: [],
  },
  create(context) {
    return {
      /** @param {any} node */
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier') return;
        const name = node.name.name;
        if (name === 'className' || name === 'class') {
          for (const piece of collectStrings(node.value, [], context.sourceCode.getScope(node))) {
            const text = piece.type === 'TemplateElement' ? (piece.value.cooked ?? '') : piece.value;
            const match = PHYSICAL_CLASS.exec(text);
            if (match) context.report({ node: piece, messageId: 'cls', data: { found: match[0].trim() } });
          }
        }
        if (name === 'style' && node.value?.type === 'JSXExpressionContainer') {
          const obj = node.value.expression;
          if (obj?.type !== 'ObjectExpression') return;
          for (const prop of obj.properties) {
            if (prop.type !== 'Property') continue;
            const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value;
            if (PHYSICAL_STYLE.has(key)) context.report({ node: prop, messageId: 'style', data: { found: key } });
            else if (
              PHYSICAL_VALUE_KEYS.has(key) &&
              prop.value?.type === 'Literal' &&
              (prop.value.value === 'left' || prop.value.value === 'right')
            ) {
              context.report({ node: prop, messageId: 'style', data: { found: `${key}: '${prop.value.value}'` } });
            }
          }
        }
      },
    };
  },
};

/** @type {import('eslint').Rule.RuleModule} */
const noPasswordInput = {
  meta: {
    type: 'problem',
    docs: { description: 'P1-F4a / AC5: Majarra never asks for a password or token. Sign-in happens in the vendor CLI.' },
    messages: { password: 'Password field. Majarra never asks for a password or token; send the person to the official CLI sign-in.' },
    schema: [],
  },
  create(context) {
    return {
      /** @param {any} node */
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier') return;
        const name = node.name.name;
        if (name !== 'type' && name !== 'autoComplete' && name !== 'autocomplete') return;
        const pieces = collectStrings(node.value, [], context.sourceCode.getScope(node));
        const hit = pieces.some((piece) => {
          const text = piece.type === 'TemplateElement' ? (piece.value.cooked ?? '') : piece.value;
          return name === 'type' ? text.trim() === 'password' : /password/.test(text);
        });
        if (hit) context.report({ node, messageId: 'password' });
      },
    };
  },
};

export default {
  meta: { name: 'majarra-i18n' },
  rules: {
    'no-inline-strings': noInlineStrings,
    'no-physical-direction': noPhysicalDirection,
    'no-password-input': noPasswordInput,
  },
};
