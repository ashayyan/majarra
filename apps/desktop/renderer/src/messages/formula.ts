import Temml from 'temml';
import 'temml/dist/Temml-Local.css';

/** A built formula before it is drawn: Temml's own tree. */
interface Drawn {
  attributes?: Record<string, string>;
  style?: Record<string, string>;
  children?: readonly Drawn[];
  toNode(): Node;
}

/** Most space and sizes a formula may ask for, in em, so it stays in its message. */
const SIZE_MAX: [number, number] = [20, 20];

/** Style written as an attribute, which the window refuses, set the way it allows. */
function styleBySetting(node: Drawn): void {
  const written = node.attributes?.style;
  if (written !== undefined && node.attributes) {
    delete node.attributes.style;
    const style = (node.style ??= {});
    for (const rule of written.split(';')) {
      const [name = '', value = ''] = rule.split(':').map((part) => part.trim());
      if (value) style[name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())] = value;
    }
  }
  node.children?.forEach(styleBySetting);
}

/**
 * The formula as MathML, or null where the TeX is wrong. Links, pictures and page names that the
 * TeX asks for are left out: it is what a bot wrote.
 */
export function drawFormula(tex: string, display: boolean): Element | null {
  try {
    const tree = Temml.__renderToMathMLTree(tex, { displayMode: display, trust: false, throwOnError: true, maxExpand: 200, maxSize: SIZE_MAX, errorColor: 'currentcolor' }) as Drawn;
    styleBySetting(tree);
    const drawn = tree.toNode() as Element;
    for (const part of [drawn, ...drawn.querySelectorAll('[id], [href]')]) {
      part.removeAttribute('id');
      part.removeAttribute('href');
    }
    return drawn;
  } catch {
    return null;
  }
}
