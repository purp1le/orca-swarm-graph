// The owner's answer to a bot's question, as the words that reach the bot. Pure: tested on made-up data.
import type { OwnerAsk } from './protocol'
import { t } from './i18n'

/**
 * `chat` — the message into the bot's chat, as the owner would type it: which item, which question (word for word,
 * with its number when the item has several) and the answer word for word. `mail` — the same for an Orca letter, which
 * also says plainly that it is the owner's answer sent by their click in Swarm Graph.
 */
export function askMessage(ask: OwnerAsk, answer: string): { chat: string; subject: string; mail: string } {
  const which = ask.of > 1 ? t('am.questionN', { i: ask.index, of: ask.of, q: ask.question }) : t('am.question', { q: ask.question })
  const core = [t('am.item', { n: ask.number, title: ask.title }), which, t('am.answer', { a: answer })]
  return {
    chat: [...core, t('am.via')].join('\n'),
    subject: t('am.subject', { n: ask.number }).slice(0, 120),
    mail: [t('am.mailHead'), ...core].join('\n')
  }
}
