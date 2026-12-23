import { useEffect, useState } from 'react'

type Sub = (d: Date) => void

// 模块级共享订阅者：整个小镇视图只保留一个 30 秒定时器。
// 头卡只显示到分钟，动态流相对时间按分钟刷新即可；之前 1 秒一次会把
// 整个镇长报告、公告与动态流每秒重绘一遍，是小镇页卡顿的隐形来源。
const subscribers = new Set<Sub>()
let timer: ReturnType<typeof setInterval> | null = null

function ensureTimer() {
  if (timer != null) return
  timer = setInterval(() => {
    const now = new Date()
    subscribers.forEach(s => s(now))
  }, 30000)
}

function stopTimerIfIdle() {
  if (subscribers.size === 0 && timer != null) {
    clearInterval(timer)
    timer = null
  }
}

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const sub: Sub = d => setNow(d)
    subscribers.add(sub)
    ensureTimer()
    return () => {
      subscribers.delete(sub)
      stopTimerIfIdle()
    }
  }, [])
  return now
}
