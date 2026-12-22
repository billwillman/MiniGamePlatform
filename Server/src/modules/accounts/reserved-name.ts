import { Problem } from '../publishing/problem'

export function checkPlayerName(name: string) {
  const normalized = name
    .normalize('NFKC')
    .replace(/[\s\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .toLowerCase()
  if (normalized.split('@')[0] === 'admin')
    throw new Problem('admin 是管理员保留名称，请换一个名字', 400)
}
