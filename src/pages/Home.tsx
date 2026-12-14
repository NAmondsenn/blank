import { useEffect, useState } from 'react'
import { ArrowRight, CalendarClock, Hourglass, Play, Plus, Sparkles, TrendingDown } from 'lucide-react'
import { api } from '../lib/api'
import { navigate } from '../lib/router'
import { ago, daysUntil, greeting, pct, SOURCE_LABEL } from '../lib/format'
import type { Subject, Suggestion, TopicSummary } from '../lib/types'
import { Ring } from '../components/Ring'
import { Spark } from '../components/Spark'

type HomeData = { subjects: Subject[]; topics: TopicSummary[]; suggestions: Suggestion[] }

const SUGGEST_ICON = { exam: CalendarClock, weak: TrendingDown, stale: Hourglass, new: Sparkles }

export function Home({ name }: { name: string }) {
  const [data, setData] = useState<HomeData | null>(null)
  const [error, setError] = useState('')

  useEffect(() => { api.get<HomeData>('/api/home').then(setData).catch(e => setError(e.message)) }, [])

  if (error) return <div className="empty-state">{error}</div>
  if (!data) return <HomeSkeleton />

  const bySubject = data.subjects.map(s => ({ subject: s, topics: data.topics.filter(t => t.subjectId === s.id) }))
  const withTopics = bySubject.filter(x => x.topics.length)
  const without = bySubject.filter(x => !x.topics.length)
  const colour = (id: number) => data.subjects.find(s => s.id === id)?.colour

  return (
    <div className="home">
      <section className="hero">
        <div>
          <h1>{greeting()}, {name.split(' ')[0]}.</h1>
          <p className="muted">What are you recalling today?</p>
        </div>
        <button className="btn primary" onClick={() => navigate('/new')}><Plus size={18} /> New topic</button>
      </section>

      {data.suggestions.length > 0 && (
        <section className="suggest" aria-label="Suggestions">
          {data.suggestions.map(s => {
            const Icon = SUGGEST_ICON[s.kind]
            return (
              <button key={s.topicId} className={`suggest-card k-${s.kind}`} style={{ '--c': colour(s.subjectId) } as React.CSSProperties}
                onClick={() => navigate(`/topic/${s.topicId}`)}>
                <span className="suggest-icon"><Icon size={17} /></span>
                <span className="suggest-text">
                  <strong>{s.title}</strong>
                  {s.detail && <small>{s.detail}</small>}
                </span>
                <ArrowRight size={16} className="suggest-go" />
              </button>
            )
          })}
        </section>
      )}

      {withTopics.map(({ subject, topics }) => {
        const days = daysUntil(subject.examDate)
        return (
          <section key={subject.id} className="subject" style={{ '--c': subject.colour } as React.CSSProperties}>
            <header className="subject-head">
              <span className="dot" />
              <h2>{subject.code}</h2>
              <span className="subject-name">{subject.name}</span>
              {days != null && days >= 0 && <span className={`exam-chip ${days <= 21 ? 'soon' : ''}`}>Exam in {days} {days === 1 ? 'day' : 'days'}</span>}
              <button className="link add" onClick={() => navigate(`/new?subject=${subject.id}`)}><Plus size={15} /> Topic</button>
            </header>
            <div className="topic-grid">
              {topics.map(t => (
                <article key={t.id} className="topic-card" onClick={() => navigate(`/topic/${t.id}`)}>
                  <div className="topic-top">
                    <div>
                      <h3>{t.name}</h3>
                      <p className="muted small">{SOURCE_LABEL[t.sourceKind]} · {t.pointCount} points</p>
                    </div>
                    <Ring value={t.stats.latest} size={54} />
                  </div>
                  <div className="topic-bottom">
                    <div className="topic-facts">
                      <span>{ago(t.stats.lastTested)}</span>
                      {t.stats.best != null && <span>Best {pct(t.stats.best)}</span>}
                    </div>
                    <Spark values={t.stats.history.map(h => h.cold)} />
                    <button className="play" aria-label={`Start ${t.name}`}
                      onClick={e => { e.stopPropagation(); navigate(`/sit/${t.id}?read=1`) }}>
                      <Play size={15} fill="currentColor" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )
      })}

      {withTopics.length === 0 && (
        <div className="empty-state big">
          <h2>Nothing to recall yet</h2>
          <p className="muted">Pick a note, a lecture PDF or write a template, and Blank turns it into something you can test yourself on.</p>
          <button className="btn primary" onClick={() => navigate('/new')}><Plus size={18} /> New topic</button>
        </div>
      )}

      {without.length > 0 && (
        <section className="quiet-subjects">
          {without.map(({ subject }) => (
            <button key={subject.id} style={{ '--c': subject.colour } as React.CSSProperties} onClick={() => navigate(`/new?subject=${subject.id}`)}>
              <span className="dot" /> {subject.code} <span className="muted">no topics yet</span> <Plus size={14} />
            </button>
          ))}
        </section>
      )}
    </div>
  )
}

function HomeSkeleton() {
  return (
    <div className="home">
      <div className="skeleton hero-sk" />
      <div className="skeleton strip-sk" />
      <div className="topic-grid">{[0, 1, 2].map(i => <div key={i} className="skeleton card-sk" />)}</div>
    </div>
  )
}
