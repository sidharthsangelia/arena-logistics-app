import { fmt } from '@/utils/helpers'
import React from 'react'

interface StatsProps {
  stats: {
    count: number
    cheapest?: {
      totalWithTax: number
      currency: string
    }
    fastest?: {
      tatDays: number
    }
  }
}

export default function Stats({ stats }: StatsProps) {
  return (
    <>
      {/* New look: one line of meta beside the toolbar instead of a box of
          three big numbers; the cards already carry the prices. */}
      <p className="hidden h-8 items-center gap-1.5 text-label text-muted-foreground v2:flex">
        <span className="font-semibold text-foreground">
          {stats.count} rate{stats.count === 1 ? '' : 's'}
        </span>
        {stats.cheapest && (
          <>
            <span aria-hidden className="text-subtle-foreground">·</span>
            from {fmt(stats.cheapest.totalWithTax, stats.cheapest.currency)}
          </>
        )}
        {stats.fastest && (
          <>
            <span aria-hidden className="text-subtle-foreground">·</span>
            fastest {stats.fastest.tatDays} day{stats.fastest.tatDays === 1 ? '' : 's'}
          </>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-8 rounded-xl border border-border bg-card px-5 py-4 v2:hidden">
        <div>
          <p className="text-xs text-muted-foreground">Quotes</p>
          <p className="text-lg font-semibold text-foreground">
            {stats.count}
          </p>
        </div>

        <div>
          <p className="text-xs text-muted-foreground">Lowest Cost</p>
          <p className="text-lg font-semibold text-foreground">
            {stats.cheapest
              ? fmt(stats.cheapest.totalWithTax, stats.cheapest.currency)
              : "Not available"}
          </p>
        </div>

        <div>
          <p className="text-xs text-muted-foreground">Fastest Transit</p>
          <p className="text-lg font-semibold text-foreground">
            {stats.fastest ? `${stats.fastest.tatDays} days` : "Not available"}
          </p>
        </div>
      </div>
    </>
  )
}
