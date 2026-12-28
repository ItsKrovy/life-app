import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useAppData, useRefreshBalance } from '../hooks/useFinance'

export function RefreshBalanceButton({
  className = 'btn хоёрдогч',
}: {
  className?: string
}) {
  const refresh = useRefreshBalance()
  const { data } = useAppData()
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const pending = data?.bankSwitch?.status === 'pending'
  const sender = data?.settings?.smsSender?.trim()

  return (
    <div className="refresh-balance-wrap">
      <button
        type="button"
        className={className}
        disabled={refresh.isPending}
        onClick={() => {
          setError('')
          setNote('')
          void refresh
            .mutateAsync()
            .then(() => setNote(pending
              ? 'Дутуу байгаа нэг баримтыг шалгах хүсэлт утсанд илгээлээ. Хоёр SMS дутуу бол эхнийх нь бүртгэгдсэний дараа дахин дарна уу.'
              : 'Банкны сүүлийн SMS-ийг шалгах хүсэлт утсанд илгээлээ. Баримт ирэхэд үлдэгдэл шинэчлэгдэнэ.'))
            .catch((e: unknown) =>
              setError(e instanceof Error ? e.message : 'Шинэчлэлт бүтэлгүйтлээ'),
            )
        }}
      >
        <RefreshCw size={16} className={refresh.isPending ? 'spin' : undefined} />
        {refresh.isPending ? 'Шинэчилж байна…' : 'Үлдэгдэл шинэчлэх'}
      </button>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!error && refresh.isPending ? (
        <p className="muted form-hint">
          {pending ? 'Шилжүүлгийн дутуу SMS-ийг шалгаж байна…' : `${sender || 'Банк'} · Сүүлийн SMS-ийг шалгаж байна…`}
        </p>
      ) : null}
      {!error && !refresh.isPending && note ? (
        <p className="muted form-hint" role="status">{note}</p>
      ) : null}
    </div>
  )
}
