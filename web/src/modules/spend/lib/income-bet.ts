import type { AppData } from '../types'

/** Annotation only: never modify the immutable receipt or any financial calculation. */
export function setIncomeBetFlag(data: AppData, transactionId: string, flagged: boolean, now = new Date()): AppData {
  if (flagged && data.bankRefundLinks?.some(link => link.creditId === transactionId))
    throw new Error('Энэ орлогыг буцаалттай холбосон байна.')
  if (!data.bankTransactions?.some((row) => row.id === transactionId && row.direction === 'income')) {
    throw new Error('Зөвхөн банкны орлого л бооцооны орлогын тамга авах боломжтой.')
  }
  const flags = data.incomeBetFlags ?? []
  if (Boolean(flags.find((flag) => flag.id === transactionId)?.flagged) === flagged) return data
  const flag = { id: transactionId, flagged, updatedAt: now.toISOString() }
  return { ...data, incomeBetFlags: [...flags.filter((row) => row.id !== transactionId), flag] }
}
