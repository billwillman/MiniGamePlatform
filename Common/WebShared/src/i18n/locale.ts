import './locale.css'
import { english } from './en'
import { japanese } from './ja'
const setting = 'flipplay.language'
function language() {
  if (import.meta.env.VITE_PHASE !== 'p20' || typeof window === 'undefined') return 'zh-CN'
  let locale = new URLSearchParams(location.search).get('lang')
  try {
    locale ??= localStorage.getItem(setting)
  } catch {
    /* Session only */
  }
  if (import.meta.env.VITE_P39 === '1' && /^ja(?:-JP)?$/i.test(locale ?? '')) return 'ja'
  return /^en(?:-[a-z]{2})?$/i.test(locale ?? '') ? 'en' : 'zh-CN'
}
export const locale = language()
export const say = (zh: string, en: string) =>
  locale === 'ja' && Object.hasOwn(japanese, zh) ? japanese[zh] : locale === 'zh-CN' ? zh : en
export function msg(source: string): string {
  if (import.meta.env.VITE_PHASE !== 'p20' || locale === 'zh-CN') return source
  const key = source.trim().replaceAll('\n', ' ')
  if (locale === 'ja' && Object.hasOwn(japanese, key))
    return source.replace(source.trim(), japanese[key])
  if (!Object.hasOwn(english, key)) return source
  return source.replace(source.trim(), english[key])
}
export function languageButton() {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'language-choice'
  b.lang = say('en', 'zh-CN')
  b.textContent = say('EN', '中文')
  b.title = say('Switch to English', '切换至简体中文')
  b.setAttribute('aria-label', b.title)
  function change(to: string) {
    const url = new URL(location.href)
    try {
      localStorage.setItem(setting, to)
      url.searchParams.delete('lang')
    } catch {
      url.searchParams.set('lang', to)
    }
    location.replace(url.href)
  }
  b.onclick = () => change(b.lang)
  if (import.meta.env.VITE_P39 === '1') {
    const group = document.createElement('span')
    group.className = 'language-options'
    const extra = document.createElement('button')
    extra.type = 'button'
    extra.lang = locale === 'ja' ? 'en' : 'ja'
    extra.textContent = locale === 'ja' ? 'EN' : '日'
    extra.title = locale === 'ja' ? 'Switch to English' : '日本語に切り替える'
    extra.setAttribute('aria-label', extra.title)
    extra.onclick = () => change(extra.lang)
    group.append(b, extra)
    return group
  }
  return b
}
// Called once before rendering dynamic data. Never rewrite user-provided content.
export function initLanguage(before?: string) {
  if (import.meta.env.VITE_PHASE !== 'p20') return
  document.documentElement.lang = locale
  if (locale !== 'zh-CN') {
    document.title = msg(document.title)
    const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (text.nextNode()) {
      const n = text.currentNode
      if (n.nodeValue?.trim()) n.nodeValue = msg(n.nodeValue)
    }
    for (const el of document.querySelectorAll('[aria-label],[placeholder],[title]')) {
      for (const attr of ['aria-label', 'placeholder', 'title']) {
        const value = el.getAttribute(attr)
        if (value) el.setAttribute(attr, msg(value))
      }
    }
  }
  if (before) document.querySelector(before)?.before(languageButton())
}
