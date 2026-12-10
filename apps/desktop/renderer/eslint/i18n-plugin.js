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

/** @param {any} node */
function isStringLike(node) {
  return (node?.type === 'Literal' && typeof node.value === 'string') || node?.type === 'TemplateLiteral';
}

/** @param {any} node */
function stringText(node) {
  if (node.type === 'Literal') return String(node.value);
  return node.quasis.map((/** @type {any} */ q) => q.value.cooked ?? '').join(' ');
}

/**
 * Collect string pieces anywhere inside a className value, including clsx('ml-2') calls.
 * @param {any} node
 * @param {any[]} out
 */
function collectStrings(node, out) {
  if (!node || typeof node.type !== 'string') return out;
  if (node.type === 'Literal' && typeof node.value === 'string') out.push(node);
  if (node.type === 'TemplateElement') out.push(node);
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const child = node[key];
    if (Array.isArray(child)) child.forEach((c) => collectStrings(c, out));
    else if (child && typeof child === 'object' && typeof child.type === 'string') collectStrings(child, out);
  }
  return out;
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
        if (isStringLike(node.expression) && HAS_LETTER.test(stringText(node.expression))) {
          context.report({ node, messageId: 'inline' });
        }
      },
      /** @param {any} node */
      JSXAttribute(node) {
        if (node.name.type !== 'JSXIdentifier' || !TEXT_ATTRS.has(node.name.name)) return;
        const value = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
        if (isStringLike(value) && HAS_LETTER.test(stringText(value))) {
          context.report({ node, messageId: 'inline' });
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
          for (const piece of collectStrings(node.value, [])) {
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
          }
        }
      },
    };
  },
};

export default {
  meta: { name: 'majarra-i18n' },
  rules: {
    'no-inline-strings': noInlineStrings,
    'no-physical-direction': noPhysicalDirection,
  },
};
