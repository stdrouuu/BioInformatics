import { english, serverEnglish } from './translations.js';

const languageKey = 'bio53-language';
export let currentLanguage = localStorage.getItem(languageKey) === 'en' ? 'en' : 'id';
export const languageEvents = new EventTarget();

const textBindings = new WeakMap();
const attributeBindings = new WeakMap();
const localized = Symbol('localized copy');
const messagePatterns = Object.keys(serverEnglish)
  .filter((text) => /\{\d+\}/.test(text))
  .map((text) => ({
    text,
    pattern: new RegExp('^' + text.split(/\{\d+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)') + '$'),
  }));

export function copy(text, ...values) {
  return { [localized]: true, text, values };
}

export function serverCopy(message) {
  if (Object.hasOwn(english, message) || Object.hasOwn(serverEnglish, message)) return copy(message);
  for (const { text, pattern } of messagePatterns) {
    const match = pattern.exec(message);
    if (match) return copy(text, ...match.slice(1));
  }
  return message;
}
export function joinCopy(values, separator) {
  return copy(values.map((_, index) => `{${index}}`).join(separator), ...values);
}

export function formatCopy(format) {
  return { [localized]: true, format };
}

export function translate(value) {
  if (!value?.[localized]) return value;
  if (value.format) return value.format(currentLanguage === 'en' ? 'en-US' : 'id-ID');
  const source = value.text;
  const translation = Object.hasOwn(english, source) ? english[source] :
    Object.hasOwn(serverEnglish, source) ? serverEnglish[source] : source;
  const template = currentLanguage === 'en' ? translation : source;
  return template.replace(/\{(\d+)\}/g, (field, index) =>
    index in value.values ? translate(value.values[index]) : field,
  );
}

export function copyNode(value) {
  if (!value?.[localized]) return value;
  const node = document.createTextNode(translate(value));
  textBindings.set(node, value);
  return node;
}

export function setCopy(node, value) {
  node.replaceChildren(copyNode(value));
}

export function setCopyAttribute(node, name, value) {
  if (value?.[localized]) {
    if (!attributeBindings.has(node)) attributeBindings.set(node, new Map());
    attributeBindings.get(node).set(name, value);
  } else {
    attributeBindings.get(node)?.delete(name);
  }
  node.setAttribute(name, String(translate(value)));
}

export function registerStaticCopy() {
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const source = node.data.trim().replace(/\s+/g, ' ');
    if (Object.hasOwn(english, source)) {
      textBindings.set(node, copy('{0}{1}{2}', node.data.match(/^\s*/)[0], copy(source), node.data.match(/\s*$/)[0]));
    }
  }
  for (const node of document.querySelectorAll('[aria-label], [title], [alt], [placeholder], meta[name="description"]')) {
    for (const name of ['aria-label', 'title', 'alt', 'placeholder', 'content']) {
      const source = node.getAttribute(name);
      if (Object.hasOwn(english, source)) setCopyAttribute(node, name, copy(source));
    }
  }
}

export function setLanguage(language) {
  currentLanguage = language === 'en' ? 'en' : 'id';
  localStorage.setItem(languageKey, currentLanguage);
  document.documentElement.lang = currentLanguage;
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (textBindings.has(node)) node.data = translate(textBindings.get(node));
    for (const [name, value] of attributeBindings.get(node) || []) {
      node.setAttribute(name, translate(value));
    }
  }
  languageEvents.dispatchEvent(new Event('change'));
}
