const dayMs = 86_400_000

export const DEFAULT_SELECTION_KEYWORDS = [
  '哈基米同人', 'Gemini同人', 'Gemini拟人', 'AI整活', 'AI小剧场', '二次元梗', '动漫梗', '表情包整活',
]

const topics = [
  ['Gemini 同人', /(?:哈基米|gemini).{0,10}(?:同人|拟人|形象|猫|二创|表情包|整活)|(?:同人|拟人|表情包).{0,10}(?:gemini|哈基米)|gemini\s*哈基米|哈基米\s*gemini/i],
  ['AI 整活', /ai.{0,6}(?:整活|小剧场|沙雕|反转|短剧|鬼畜)|人工智能.{0,6}(?:整活|小剧场)|大模型.{0,6}整活|(?:整活|鬼畜).{0,6}ai/i],
  ['二次元梗', /(?:二次元|动漫|动画|番剧|动漫角色).{0,8}(?:梗|名场面|整活|玩梗|鬼畜)|表情包整活|动漫梗|(?:梗|鬼畜).{0,8}(?:二次元|动漫)/i],
]

const neat = (value) => String(value ?? '').normalize('NFKC').replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/gu, '').replace(/\s+/gu, ' ').trim()
const fold = (value) => neat(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const asId = (value) => /^\d{6,24}$/u.test(String(value ?? '')) ? String(value) : ''
const textOf = (video) => [video?.title, video?.desc, ...(Array.isArray(video?.tags) ? video.tags.filter((tag) => typeof tag === 'string') : [])].map(neat).join(' ')
const topicLabels = (text) => topics.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)

export function selectionDescription(title, value) {
  const clean = neat(value).replace(/https?:\/\/[^\s]+/giu, '').replace(/\[CQ:[^\]]*\]/giu, '').trim()
  const remainder = clean.startsWith(neat(title)) ? clean.slice(neat(title).length).trim() : clean
  return remainder.replace(/#[^#\s]+/gu, '').trim().length >= 12 ? remainder.slice(0, 220) : ''
}

export function rankSelections(items, { keywords = [], seen = new Set(), skipOverMin = 60, skimOverMin = 5 } = {}) {
  const hints = keywords.map((word) => [neat(word), fold(word)]).filter(([, token]) => token.length >= 2)
  const focusTopics = new Set(hints.flatMap(([word]) => topicLabels(word)))
  const unique = new Map()
  for (const item of items) {
    const id = asId(item?.aweme_id)
    if (id && !seen.has(id) && neat(item.title) && !unique.has(id)) unique.set(id, item)
  }
  return [...unique.values()].flatMap((video) => {
    const mins = (Math.max(0, Number(video.duration) || 0)) / 60000
    if (mins > skipOverMin) return []
    const metadata = textOf(video)
    const normalized = fold(metadata)
    const matched = hints.filter(([, hint]) => normalized.includes(hint)).map(([word]) => word)
    const matchedTopics = topicLabels(metadata)
    const focused = matchedTopics.filter((topic) => focusTopics.has(topic))
    const relevant = matched.length * 3 + focused.length * 2
    if (hints.length && !relevant) return []
    const popularity = Math.log10(Math.max(0, Number(video.digg) || 0) + 10) * 10
    const score = popularity + (mins > 1 / 3 && mins < 10 ? 3 : 0)
    return [{ ...video, mins, skim: mins > skimOverMin, score, watched: false, partial: undefined, selectionMoment: undefined,
      selection: { topics: matchedTopics, keywords: matched.slice(0, 4), relevance: relevant } }]
  }).sort((a, b) => b.selection.relevance - a.selection.relevance || b.score - a.score)
}

export function selectionReason(video) {
  const selection = video?.selection ?? {}
  const labels = [...new Set([...(selection.topics ?? []), ...(selection.keywords ?? [])])].slice(0, 3)
  return labels.length ? `标题或标签与${labels.join('、')}相关。` : '根据标题和推荐流热度选作候选。'
}

export function reliableMoment(segments, duration, video) {
  if (!Array.isArray(segments) || !Number.isFinite(duration) || duration <= 0) return null
  const category = new Set(video?.selection?.topics ?? topicLabels(textOf(video)))
  const keywords = (video?.selection?.keywords ?? []).map(fold).filter(Boolean)
  const samples = segments.flatMap((segment) => {
    const start = Number(segment?.start), end = Number(segment?.end)
    const text = neat(segment?.text)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > duration + 0.5 || text.length < 8) return []
    const normalized = fold(text)
    const relevance = topicLabels(text).filter((topic) => category.has(topic)).length + keywords.filter((word) => normalized.includes(word)).length
    return relevance ? [{ at: Math.floor(start), text: [...text].slice(0, 22).join(''), relevance }] : []
  }).sort((a, b) => b.relevance - a.relevance || a.at - b.at)
  if (!samples.length) return null
  const { at, text } = samples[0]
  return { at, text }
}

export function momentTime(seconds) {
  const at = Number(seconds)
  if (!Number.isSafeInteger(at) || at < 0 || at > 3600) return ''
  return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`
}

const asksForPicks = /(?:今天|最近|刚才).{0,12}(?:抖音.{0,8}(?:刷|看|挑)|(?:刷到|看到|挑到|看了).{0,9}(?:抖音|什么|哪些|有趣|好玩|梗))|(?:抖音).{0,10}(?:精选|有什么好玩|挑了什么|看到什么)/iu
const genericChunk = new Set(['你看过吗', '你知道吗', '你听说过', '是什么意思', '你觉得呢', '你怎么看', '你觉得怎么样'])

function contentOverlap(query, candidate) {
  const text = neat(query).replace(/你(?:觉得|知道|看过|听说过|有没有)|这个|那个|视频|抖音|什么|怎么样/gu, ' ')
  const normalized = fold(candidate)
  const parts = text.match(/[a-z][\w+.-]{3,}|[\p{Script=Han}]{4,}/giu) ?? []
  return parts.some((part) => {
    if (genericChunk.has(part)) return false
    if (/^[a-z]/i.test(part)) return !/^gemini$/i.test(part) && normalized.includes(fold(part))
    for (let i = 0; i + 4 <= part.length; i++) if (normalized.includes(part.slice(i, i + 4))) return true
    return false
  })
}

export function recallSelections(picks, utterance, { now = Date.now(), limit = 2 } = {}) {
  const query = neat(utterance)
  if (!query || !picks || typeof picks !== 'object') return []
  const explicit = asksForPicks.test(query)
  const requestedTopics = topicLabels(query)
  const found = Object.values(picks).flatMap((video) => {
    const id = asId(video?.aweme_id)
    const title = neat(video?.title).slice(0, 130)
    const at = Date.parse(video?.at || video?.day || '')
    if (!id || !title || video.source === 'headless-action' || !Number.isFinite(at) || now - at > 7 * dayMs || at > now + 60_000) return []
    const storedTopics = topicLabels(textOf(video))
    const topicHits = requestedTopics.filter((topic) => storedTopics.includes(topic)).length
    const exact = contentOverlap(query, title)
    if (!explicit && !topicHits && !exact) return []
    const moment = video.watched === true && video.selectionMoment
      ? { time: momentTime(video.selectionMoment.at), transcript: neat(video.selectionMoment.text).slice(0, 22) } : null
    const description = selectionDescription(title, video.desc)
    const transcript = video.watched === true ? neat(video.transcript).slice(0, 140) : ''
    const evidence = video.watched === true ? (video.partial ? 'partial_transcript' : 'transcript')
      : description ? 'public_description' : 'title_or_tags'
    return [{ id, at, relevance: 3 * topicHits + (exact ? 4 : 0), title, url: `https://www.douyin.com/video/${id}`,
      topics: storedTopics, evidence, description, transcript, ...(moment?.time && moment.transcript ? { moment } : {}) }]
  }).sort((a, b) => b.relevance - a.relevance || Number(Boolean(b.transcript || b.moment)) - Number(Boolean(a.transcript || a.moment))
    || Number(Boolean(b.description)) - Number(Boolean(a.description)) || b.at - a.at)
  const seen = new Set()
  return found.filter(({ id }) => {
    if (seen.has(id)) return false
    seen.add(id)
    return true
  }).slice(0, limit)
    .map(({ title, url, topics, evidence, description, transcript, moment }) => ({ title, url, topics, evidence,
      ...(description ? { description } : {}), ...(transcript ? { transcript_excerpt: transcript } : {}), ...(moment ? { moment } : {}) }))
}
