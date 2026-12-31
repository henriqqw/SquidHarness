/**
 * The mark of one model provider: a stored site icon, else the bundled
 * `simple-icons` mark (CC0-1.0) its route id or API host names, else a
 * monogram whose letters and color follow from the route id alone. Nothing
 * here sends a request: a stored icon renders only from a `data:image/` URI
 * through `<img>`, so an SVG icon cannot run script or load anything, and
 * bundled marks take `currentColor`.
 */

import {
  siAlibabacloud,
  siAnthropic,
  siCloudflare,
  siDeepseek,
  siGithubcopilot,
  siGooglecloud,
  siGooglegemini,
  siHuggingface,
  siKimi,
  siLmstudio,
  siMeta,
  siMinimax,
  siMistralai,
  siMoonshotai,
  siNvidia,
  siOllama,
  siOpenrouter,
  siPerplexity,
  siQwen,
  siVercel,
  siXiaomi,
} from 'simple-icons'
import type { SimpleIcon } from 'simple-icons'
import css from './ProviderGlyph.module.css'

/** Squid project icon (32x32 PNG from the app's favicon). */
const SQUID_ICON = 'data:image/png;base64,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'

/**
 * Route id to mark. A route matches a key when it equals it or starts with
 * the key and a hyphen (`xiaomi-token-plan-cn`), and the longest key wins.
 */
const ROUTE_MARKS: Readonly<Record<string, SimpleIcon>> = {
  anthropic: siAnthropic,
  deepseek: siDeepseek,
  mistral: siMistralai,
  google: siGooglegemini,
  gemini: siGooglegemini,
  'google-vertex': siGooglecloud,
  openrouter: siOpenrouter,
  ollama: siOllama,
  moonshotai: siMoonshotai,
  kimi: siKimi,
  qwen: siQwen,
  huggingface: siHuggingface,
  nvidia: siNvidia,
  minimax: siMinimax,
  cloudflare: siCloudflare,
  'github-copilot': siGithubcopilot,
  vercel: siVercel,
  meta: siMeta,
  xiaomi: siXiaomi,
  perplexity: siPerplexity,
  lmstudio: siLmstudio,
  alibaba: siAlibabacloud,
}

/**
 * API host suffix to mark, for a route whose id names no mark. A host matches
 * a suffix when it equals it or is a subdomain of it; the longest suffix wins.
 */
const HOST_MARKS: Readonly<Record<string, SimpleIcon>> = {
  'anthropic.com': siAnthropic,
  'deepseek.com': siDeepseek,
  'mistral.ai': siMistralai,
  'generativelanguage.googleapis.com': siGooglegemini,
  'aiplatform.googleapis.com': siGooglecloud,
  'openrouter.ai': siOpenrouter,
  'ollama.com': siOllama,
  'moonshot.ai': siMoonshotai,
  'moonshot.cn': siMoonshotai,
  'kimi.com': siKimi,
  'dashscope.aliyuncs.com': siQwen,
  'aliyuncs.com': siAlibabacloud,
  'huggingface.co': siHuggingface,
  'nvidia.com': siNvidia,
  'minimax.io': siMinimax,
  'minimaxi.com': siMinimax,
  'cloudflare.com': siCloudflare,
  'githubcopilot.com': siGithubcopilot,
  'vercel.sh': siVercel,
  'meta.ai': siMeta,
  'xiaomimimo.com': siXiaomi,
  'perplexity.ai': siPerplexity,
}

/** Monogram fills; each meets contrast against the monogram's light letters. */
const MONOGRAM_TONES = 8

function longestMatch(candidates: Readonly<Record<string, SimpleIcon>>, matches: (key: string) => boolean): SimpleIcon | undefined {
  let match: SimpleIcon | undefined
  let matched = 0
  for (const [key, icon] of Object.entries(candidates)) {
    if (key.length > matched && matches(key)) {
      match = icon
      matched = key.length
    }
  }
  return match
}

function hostOf(baseURL: string | undefined): string | undefined {
  if (baseURL === undefined || !URL.canParse(baseURL)) return undefined
  return new URL(baseURL).hostname.toLowerCase()
}

/**
 * The bundled mark one provider route shows.
 * @param provider - the route id.
 * @param baseURL - the route's API endpoint, when known.
 * @returns the mark, or undefined when neither the id nor the host names one.
 */
export function providerMark(provider: string, baseURL?: string): SimpleIcon | undefined {
  const id = provider.toLowerCase()
  const byRoute = longestMatch(ROUTE_MARKS, key => id === key || id.startsWith(`${key}-`))
  if (byRoute !== undefined) return byRoute
  const host = hostOf(baseURL)
  if (host === undefined) return undefined
  return longestMatch(HOST_MARKS, suffix => host === suffix || host.endsWith(`.${suffix}`))
}

/**
 * The monogram of a route without a mark: the initials of its first two
 * id segments, or its first two letters, and a fill indexed by a hash of the id.
 * @param provider - the route id.
 * @returns the letters and the fill index, both stable for the id.
 */
export function providerMonogram(provider: string): { letters: string; tone: number } {
  const segments = provider.split(/[^a-z0-9]+/iu).filter(segment => segment.length > 0)
  const letters = segments.length >= 2
    ? segments.slice(0, 2).map(segment => segment.slice(0, 1)).join('')
    : provider.replace(/[^a-z0-9]/giu, '').slice(0, 2)
  let hash = 0
  for (let index = 0; index < provider.length; index += 1) hash = (hash * 31 + provider.charCodeAt(index)) >>> 0
  return { letters: letters.toUpperCase(), tone: hash % MONOGRAM_TONES }
}

/** Props of {@link ProviderGlyph}. */
export interface ProviderGlyphProps {
  /** Provider route id. */
  provider: string
  /** The route's API endpoint; its host names a mark when the id does not. */
  baseURL?: string | undefined
  /** Stored site icon; only a `data:image/` URI renders. */
  icon?: string | undefined
  /** Square edge in px. */
  size?: number | undefined
}

/**
 * Render a provider's stored icon, bundled mark, or monogram. Decorative: the
 * provider's name sits beside it.
 * @param props - the route, its endpoint, its stored icon, and the size.
 * @returns the glyph.
 */
export function ProviderGlyph({ provider, baseURL, icon, size = 24 }: ProviderGlyphProps) {
  const style = { width: size, height: size }
  if (icon !== undefined && icon.startsWith('data:image/')) {
    return <img className={css.image} src={icon} alt="" aria-hidden width={size} height={size} data-provider-glyph="icon" />
  }
  if (provider.startsWith('opencode')) {
    return <img className={css.image} src={SQUID_ICON} alt="" aria-hidden width={size} height={size} data-provider-glyph="icon" />
  }
  const mark = providerMark(provider, baseURL)
  if (mark !== undefined) {
    return (
      <span className={css.glyph} style={style} aria-hidden data-provider-glyph="mark">
        <svg width={size} height={size} viewBox="-2 -2 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d={mark.path} fill="currentColor" />
        </svg>
      </span>
    )
  }
  const { letters, tone } = providerMonogram(provider)
  return (
    <span
      className={css.monogram}
      style={{ ...style, fontSize: Math.round(size * 0.42) }}
      aria-hidden
      data-provider-glyph="monogram"
      data-tone={tone}
      data-letters={letters}
    />
  )
}
