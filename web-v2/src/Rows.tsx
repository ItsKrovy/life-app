import {
  ArrowRightIcon,
  CoffeeIcon,
  TaxiIcon,
  BasketIcon,
  ForkKnifeIcon,
  ReceiptIcon,
  ShoppingBagIcon,
  BankIcon,
  WalletIcon,
  ArrowDownLeftIcon,
  PhoneIcon,
  LightningIcon,
  PiggyBankIcon,
  WrenchIcon,
  SpotifyLogoIcon,
} from '@phosphor-icons/react'
import { useDemo } from './context'
import { dateLabel, money, remaining, type Entry, type Item } from './model'
import type { Page } from './navigation'

export function PanelTitle({ title, page }: { title: string; page?: Page }) {
  return (
    <div className="panel-head">
      <h2>{title}</h2>
      {page && (
        <a className="more" href={'#' + page}>
          Бүгд <ArrowRightIcon size={16} weight="bold" />
        </a>
      )}
    </div>
  )
}

const categoryStyles = {
  Кофе: [CoffeeIcon, 'sand'],
  Унаа: [TaxiIcon, 'sky'],
  Хүнс: [BasketIcon, 'mint'],
  Хоол: [ForkKnifeIcon, 'sand'],
  'Худалдан авалт': [ShoppingBagIcon, 'purple'],
  Үйлчилгээ: [WrenchIcon, 'sky'],
  Орлого: [ArrowDownLeftIcon, 'mint'],
  Хуримтлал: [PiggyBankIcon, 'purple'],
  Зээл: [BankIcon, 'sand'],
  Төлбөр: [ReceiptIcon, 'rose'],
  Бусад: [WalletIcon, 'sky'],
} as const

export function EntryRow({ entry }: { entry: Entry }) {
  const { data, open } = useDemo()
  const [Icon, tone] = categoryStyles[entry.category]
  const when = entry.day === 0 ? 'Өнөөдөр' : entry.day === -1 ? 'Өчигдөр' : dateLabel(data.today, entry.day)
  return (
    <button className="list-row entry" onClick={() => open({ kind: 'entry', entry })}>
      <span className={'tile ' + tone}>
        <Icon size={22} weight="duotone" />
      </span>
      <span className="row-copy">
        <b>{entry.title}</b>
        <small>
          {when} · {entry.time}
        </small>
      </span>
      <span className="category">{entry.category}</span>
      <b className={entry.amount > 0 ? 'positive' : ''}>
        {entry.amount > 0 ? '+' : '−'}
        {money(Math.abs(entry.amount))}
      </b>
    </button>
  )
}

function Brand({ id }: { id: string }) {
  switch (id) {
    case 'netflix':
      return (
        <span className="tile netflix" aria-hidden="true">
          <svg width="19" height="25" viewBox="0 0 19 25">
            <path fill="#b20710" d="M2 1h5v23l-5 .6ZM12 1h5v23.6l-5-.6Z" />
            <path fill="#ff0920" d="M2 1h5l10 23.6-5.2-.7Z" />
          </svg>
        </span>
      )
    case 'spotify':
      return (
        <span className="tile spotify">
          <SpotifyLogoIcon size={52} weight="fill" />
        </span>
      )
    case 'internet':
      return (
        <span className="tile univision" aria-hidden="true">
          U
        </span>
      )
    case 'phone':
      return (
        <span className="tile purple">
          <PhoneIcon size={23} weight="duotone" />
        </span>
      )
    case 'wifi':
      return (
        <span className="tile sand">
          <LightningIcon size={23} weight="duotone" />
        </span>
      )
    default:
      return (
        <span className="tile sky">
          <ReceiptIcon size={22} />
        </span>
      )
  }
}
export function BillRow({ item, loan = false }: { item: Item; loan?: boolean }) {
  const { data, open } = useDemo()
  const due = remaining(data, item)
  return (
    <button className="list-row" disabled={!due} onClick={() => open({ kind: 'pay', item, loan })}>
      {loan ? (
        <span className="tile sky">
          <BankIcon size={22} />
        </span>
      ) : (
        <Brand id={item.id} />
      )}
      <span className="row-copy">
        <b>{item.name}</b>
        <small>
          {dateLabel(data.today, item.due)}
          {item.due === 1 && due > 0 ? ' · Маргааш' : ''}
        </small>
      </span>
      {due ? <b>{money(due)}</b> : <b className="positive">Төлсөн</b>}
    </button>
  )
}
