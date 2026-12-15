import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Link } from '../lib/router'
import { NO_SUBJECTS, SKY_INTRO, skyCountText } from '../lib/sky'
import type { SkyData } from '../lib/types'
import { Constellations } from '../components/stars/Constellations'
import './topics.css'

// Every topic, as Tonight's constellation columns in full: three across on a wide screen, one on a phone. A
// constellation's header opens the sky on it, a star's row the sky on that star, the others shadowed (his note 3).
// With no stars it invites the first; with no subject yet, it points to Tidal, where subjects come from (ruling R17).

export function TopicsPage({ tidalUrl }: { tidalUrl: string }) {
  const [data, setData] = useState<SkyData | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api.get<SkyData>('/api/sky')
      .then(d => {
        setError('')
        setData(d)
      })
      .catch(e => setError(e instanceof Error ? e.message : 'Something went wrong'))
  }, [])
  useEffect(load, [load])

  const stars = data?.stars ?? []
  const subjects = data?.subjects ?? []
  const constellations = new Set(stars.map(s => s.subjectId)).size

  return (
    <main className="tp">
      <header className="tp-head">
        <h1>Topics</h1>
        <p>{data ? skyCountText(stars.length, constellations) : '\u00a0'}</p>
      </header>
      {data && !stars.length && (
        <div className="tp-empty">
          <p>{SKY_INTRO}</p>
          {subjects.length > 0 ? (
            <Link className="pill" to="/new">Light your first star</Link>
          ) : (
            <>
              <p>{NO_SUBJECTS}</p>
              {tidalUrl && <a className="pill" href={tidalUrl}>Open Tidal</a>}
            </>
          )}
        </div>
      )}
      {data && subjects.length > 0 && <Constellations subjects={subjects} stars={stars} level={2} />}
      {!data && error && (
        <div className="tp-empty" role="alert">
          <h2>Your topics didn't load</h2>
          <p>{error}</p>
          <button type="button" className="pill-glass" onClick={load}>Try again</button>
        </div>
      )}
    </main>
  )
}
