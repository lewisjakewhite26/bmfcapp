import type { SquadMember } from '../types'
import { isMockDataMode } from './clubApi'
import { supabase } from './supabase'

/**
 * Shared sponsor logos: files dropped into the `sponsors` folder of the
 * `sponsor-logos` bucket (Supabase → Storage), named after the sponsor.
 * Every player with that sponsor uses the file unless they have their own
 * logo uploaded in the app, which always wins.
 */

export const SHARED_LOGO_FOLDER = 'sponsors'

/** Types the bucket accepts (see migration 048). */
const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i

/** Words that don't help tell sponsors apart. */
const IGNORED_WORDS = new Set(['ltd', 'limited', 'the', 'and', 'co', 'logo', 'logos', 'final', 'new', 'official'])

export interface SharedLogoFile {
  /** File name as it appears in Supabase, e.g. "Lines Valeting.png". */
  name: string
  /** Storage path within the bucket, URL-safe. */
  path: string
}

export function sponsorWords(text: string, ignored: Set<string> = IGNORED_WORDS): string[] {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !ignored.has(w))
}

/** Words in a file name, without the extension or a trailing copy number ("logo-2", "logo (1)"). */
export function logoFileWords(fileName: string, ignored: Set<string> = IGNORED_WORDS): string[] {
  const words = sponsorWords(fileName.replace(/\.[a-z0-9]+$/i, ''), ignored)
  if (words.length > 1 && /^\d+$/.test(words[words.length - 1])) words.pop()
  return words
}

/** Same word, or an initial standing for it ("D Redfern" = "David Redfern"). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  if (a.length === 1 && /[a-z]/.test(a)) return b.startsWith(a)
  if (b.length === 1 && /[a-z]/.test(b)) return a.startsWith(b)
  return false
}

function hasWord(list: string[], word: string): boolean {
  return list.some((w) => sameWord(w, word))
}

/**
 * Finds the file for a sponsor. Exact matches win; otherwise one name must
 * contain all the words of the other ("mess.png" → "Mess Sedgefield",
 * "lines-valeting-north-east.jpg" → "Lines Valeting"), preferring the
 * closest. Returns null when nothing fits.
 */
export function matchSharedLogo(
  sponsorName: string,
  files: SharedLogoFile[],
  ignored: Set<string> = IGNORED_WORDS,
): SharedLogoFile | null {
  const sponsor = sponsorWords(sponsorName, ignored)
  if (!sponsor.length) return null
  let best: { file: SharedLogoFile; score: number } | null = null
  for (const file of files) {
    const words = logoFileWords(file.name, ignored)
    if (!words.length) continue
    const fileInSponsor = words.every((w) => hasWord(sponsor, w))
    const sponsorInFile = sponsor.every((w) => hasWord(words, w))
    if (!fileInSponsor && !sponsorInFile) continue
    const shared = words.filter((w) => hasWord(sponsor, w))
    // Initials alone never make a match: "D Redfern" mustn't pick up "DGS".
    if (words.filter((w) => sponsor.includes(w)).join('').length < 3) continue
    const extra = Math.abs(words.length - sponsor.length)
    const score = (fileInSponsor && sponsorInFile ? 1000 : 0) + shared.length * 10 - extra
    if (!best || score > best.score || (score === best.score && file.name < best.file.name)) best = { file, score }
  }
  return best?.file ?? null
}

/** Lists image files in a storage folder. Never throws: on any problem the app carries on without them. */
export async function listSharedImages(bucket: string, folder: string): Promise<SharedLogoFile[]> {
  if (isMockDataMode()) return []
  try {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(folder, { limit: 1000, sortBy: { column: 'name', order: 'asc' } })
    if (error || !data) return []
    return data
      .filter((f) => IMAGE_FILE.test(f.name))
      .map((f) => ({ name: f.name, path: `${folder}/${encodeURIComponent(f.name)}` }))
  } catch {
    return []
  }
}

/**
 * Logos shipped with the app (public/sponsors), for sponsors whose logo
 * isn't in Supabase yet. A file of the same name in Supabase always wins.
 * Add a file there and list its name here.
 */
export const BUNDLED_SPONSOR_LOGOS = [
  'DGS Limited.png',
  'Hallimond and Sons Plastering and Rendering.png',
  'Hockings Butchery.png',
  'Lew and Als Mobile Mince and Dumplings.png',
  'Post Office.jpg',
  'Sqew.png',
  'Three Horseshoes.png',
  'Turnbulls FC Clothing.png',
  'Village Dairy Farm.png',
]

/** Bundled files that are photos (a shopfront, say) rather than logos: shown full-bleed, not on a logo card. */
export const BUNDLED_SPONSOR_PHOTOS = new Set(['Post Office.jpg'])

export function isSponsorPhoto(fileName: string | null | undefined): boolean {
  return !!fileName && BUNDLED_SPONSOR_PHOTOS.has(fileName)
}

export function bundledSponsorLogos(origin: string, base = '/'): SharedLogoFile[] {
  return BUNDLED_SPONSOR_LOGOS.map((name) => ({
    name,
    path: `${origin}${base}sponsors/${encodeURIComponent(name)}`,
  }))
}

/** Supabase sponsors folder plus the app's own logos (Supabase wins on a name clash). */
export function mergeSharedLogos(fromSupabase: SharedLogoFile[], bundled: SharedLogoFile[]): SharedLogoFile[] {
  const key = (name: string) => logoFileWords(name).join(' ')
  const taken = new Set(fromSupabase.map((f) => key(f.name)))
  return [...fromSupabase, ...bundled.filter((f) => !taken.has(key(f.name)))]
}

export async function listSharedSponsorLogos(): Promise<SharedLogoFile[]> {
  const fromSupabase = await listSharedImages('sponsor-logos', SHARED_LOGO_FOLDER)
  if (typeof window === 'undefined') return fromSupabase
  return mergeSharedLogos(fromSupabase, bundledSponsorLogos(window.location.origin, import.meta.env.BASE_URL ?? '/'))
}

/** "Lines Valeting light.png": the version used on the light design. */
const LIGHT_VARIANT = /[\s_-]+light(\s*\(\d+\)|[\s_-]*\d+)?\.[a-z0-9]+$/i

export function isLightVariant(fileName: string): boolean {
  return LIGHT_VARIANT.test(fileName)
}

/** Finds a sponsor's main and light logo files by name (for sponsors that aren't on a player). */
export function sponsorLogoFiles(name: string, files: SharedLogoFile[]): { main: SharedLogoFile | null; light: SharedLogoFile | null } {
  const main = files.filter((f) => !isLightVariant(f.name))
  const light = files
    .filter((f) => isLightVariant(f.name))
    .map((f) => ({ name: f.name.replace(LIGHT_VARIANT, '.png'), path: f.path }))
  return { main: matchSharedLogo(name, main), light: matchSharedLogo(name, light) }
}

/**
 * Fills in shared logos for players with a sponsor but no logo of their own,
 * plus the sponsor's light-design version when the folder has one.
 */
export function withSharedSponsorLogos(squad: SquadMember[], files: SharedLogoFile[]): SquadMember[] {
  if (!files.length) return squad
  const main = files.filter((f) => !isLightVariant(f.name))
  const light = files
    .filter((f) => isLightVariant(f.name))
    .map((f) => ({ ...f, matchName: f.name.replace(LIGHT_VARIANT, '.png') }))
  return squad.map((p) => {
    if (!p.sponsor_name?.trim()) return p
    const lightMatch = matchSharedLogo(
      p.sponsor_name,
      light.map((f) => ({ name: f.matchName, path: f.path })),
    )
    const lightUrl = lightMatch?.path ?? null
    if (p.sponsor_logo_url) return lightUrl ? { ...p, sponsor_logo_light_url: lightUrl } : p
    const file = matchSharedLogo(p.sponsor_name, main)
    if (!file) return lightUrl ? { ...p, sponsor_logo_light_url: lightUrl } : p
    return { ...p, sponsor_logo_url: file.path, sponsor_logo_shared_file: file.name, sponsor_logo_light_url: lightUrl }
  })
}

export interface SponsorChoice {
  /** "Sqew" — the file name without its extension. */
  name: string
  logoPath: string
  /** The sponsor's light-design file, when the folder has one. */
  lightLogoPath: string | null
}

/**
 * Every sponsor with a logo file, for choosing a home game sponsor.
 * Pass the squad to leave out sponsors tied to a player (they belong on that player's posts).
 */
export function sponsorChoices(files: SharedLogoFile[], squad: Pick<SquadMember, 'sponsor_name'>[] = []): SponsorChoice[] {
  const light = files
    .filter((f) => isLightVariant(f.name))
    .map((f) => ({ ...f, name: f.name.replace(LIGHT_VARIANT, '.png') }))
  const main = files.filter((f) => !isLightVariant(f.name))
  const playerFiles = new Set<string>()
  for (const p of squad) {
    if (!p.sponsor_name?.trim()) continue
    const file = matchSharedLogo(p.sponsor_name, main)
    if (file) playerFiles.add(file.name)
  }
  return main
    .filter((f) => !playerFiles.has(f.name))
    .map((f) => {
      const name = f.name.replace(/\.[a-z0-9]+$/i, '')
      return { name, logoPath: f.path, lightLogoPath: matchSharedLogo(name, light)?.path ?? null }
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))
}

const NAME_ONLY_KEY = 'bmfc-graphics-name-only-sponsors'

/** Home game sponsors with no logo, typed in by an admin. Kept on this device. */
export function loadNameOnlySponsors(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(NAME_ONLY_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((n): n is string => typeof n === 'string' && !!n.trim()) : []
  } catch {
    return []
  }
}

export function saveNameOnlySponsors(names: string[]): void {
  try {
    localStorage.setItem(NAME_ONLY_KEY, JSON.stringify(names))
  } catch {
    // Not saved; the list still applies on this visit.
  }
}

/** File-safe version of a sponsor's name for its logo file in the sponsors folder. */
export function sharedLogoFileBase(name: string): string {
  return name
    .replace(/[^A-Za-z0-9 &-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}
