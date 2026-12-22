import {
  audienceRatings,
  contentLabels,
  type GameMetadata,
  type CreatorProject,
  type CreatorVersion,
  type ReviewRound,
} from '@mini/contracts'
import { labelNames, ratingName, roundTitle, say } from '@mini/web-shared'
import { actions, button, close, field, node, open, panel, request, run } from './ui'
import { checks } from './studio'
import './product.css'

export function contentFields(meta: GameMetadata, locked: boolean) {
  const rating = node('select')
  for (const value of ['', ...audienceRatings]) rating.append(new Option(ratingName(value), value))
  rating.disabled = locked
  rating.value = meta.rating || ''
  const labels = node('div', '', 'content-labels')
  const options = contentLabels.map((key) => {
    const input = node('input')
    input.type = 'checkbox'
    input.checked = !!meta.labels?.includes(key)
    input.disabled = locked
    const label = node('label')
    label.append(input, labelNames[key])
    labels.append(label)
    return { key, input }
  })
  panel.append(
    field(say('作者建议年龄', 'Suggested age'), rating),
    node('b', say('内容标签', 'Content labels')),
    labels,
  )
  const languages = (['ja', 'en'] as const).map((lang) => {
    const section = node('details', '', 'local-copy')
    const description = node('textarea'),
      notes = node('textarea')
    description.maxLength = 400
    notes.maxLength = 180
    notes.readOnly = description.readOnly = locked
    description.value = meta.translations?.[lang]?.description || ''
    notes.value = meta.translations?.[lang]?.notes || ''
    section.append(
      node('summary', lang === 'ja' ? '日本語' : 'English'),
      field(say('游戏简介', 'Description'), description),
      field(say('本次更新', 'Release notes'), notes),
    )
    panel.append(section)
    return { lang, description, notes }
  })
  return () => {
    const translations: GameMetadata['translations'] = {}
    for (const { lang, description, notes } of languages)
      if (description.value.trim() || notes.value.trim())
        translations[lang] = { description: description.value, notes: notes.value }
    return {
      rating: audienceRatings.find((x) => x === rating.value),
      labels: options.filter((x) => x.input.checked).map((x) => x.key),
      translations,
    }
  }
}

export function feedback(p: CreatorProject, v: CreatorVersion) {
  let live = true
  const path = (snapshot: string) => 'creator/games/' + p.id + '/' + snapshot + '/rounds'
  open(say('整改记录', 'Review history'), () => {
    live = false
  })
  const draft = new Map<string, string>()
  async function load() {
    const { rounds } = await request<{ rounds: ReviewRound[] }>(path(v.snapshot))
    if (!live) return
    panel.replaceChildren()
    actions.replaceChildren(button(say('刷新', 'Refresh'), () => run(load)))
    if (!rounds.length) panel.append(node('p', say('还没有逐项整改意见。', 'No review tasks yet.')))
    for (const row of rounds) {
      const item = node('details', '', 'round-item')
      item.open = row === rounds[0]
      item.append(node('summary', roundTitle(row)))
      const editable = item.open && !p.channels.blocked && ['open', 'answered'].includes(row.state)
      function editor(action: string, title: string, index?: number) {
        const input = node('textarea')
        input.maxLength = 320
        const key = row.revision + '-' + action + '-' + index
        input.value = draft.get(key) ?? (index === undefined ? '' : row.replies[index] || '')
        input.oninput = () => draft.set(key, input.value)
        const save = button(title, () =>
          run(async () => {
            if (!input.value.trim()) throw Error(say('请填写说明', 'A message is required'))
            await request(path(row.snapshot), {
              revision: row.revision,
              stamp: row.stamp,
              action,
              item: index,
              text: input.value,
            })
            draft.delete(key)
            await load()
          }),
        )
        item.append(field(title, input), save)
      }
      for (const [i, issue] of row.issues.entries()) {
        item.append(node('h3', i + 1 + '. ' + issue))
        if (editable)
          editor(
            'reply',
            row.replies[i] ? say('更新回复', 'Update reply') : say('保存回复', 'Save reply'),
            i,
          )
        else item.append(node('p', row.replies[i] || '—'))
      }
      if (row.appeal)
        item.append(node('b', say('申诉', 'Appeal')), node('p', row.appeal), node('p', row.finding))
      else if (editable) editor('appeal', say('提交申诉', 'File appeal'))
      if (row.state === 'answered' && item.open) {
        item.append(
          node(
            'p',
            say(
              '同版需重新试跑后再申请推荐。也可发布通过试跑的修正版，再申请推荐。',
              'Retest before resubmitting this version, or publish a tested update and submit it.',
            ),
          ),
        )
        const target = p.versions.find((x) => x.snapshot === row.snapshot)
        if (target)
          actions.append(
            button(
              say('复测原版', 'Retest original'),
              () => {
                close()
                checks(p, target)
              },
              'primary',
            ),
          )
      }
      panel.append(item)
    }
  }
  void run(load)
}
