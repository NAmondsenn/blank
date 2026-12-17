import type { CSSProperties } from 'react'
import { Link } from '../../lib/router'
import { countsText, skyCounts, stageLabel } from '../../lib/sky'
import { listOrder } from '../../lib/tonight'
import type { SkyStar, Subject } from '../../lib/types'
import { Health, StarRow } from './SkyCard'
import './constellations.css'

// The constellations as columns (stars-home): each subject's code and name, its health, and its stars, the ones that
// need him first, every one (the topics page; Tonight no longer lists them, his look of 17 December). His note 3: a star
// opens the sky toggled to its constellation with that star picked, the others still there, quieter; the header opens
// the sky on the constellation. Each column's parts share rows with its neighbours' (constellations.css), so a name
// that wraps doesn't push its bar out of line.

const skyOf = (subjectId: number, starId?: number) => `/sky?subject=${subjectId}${starId == null ? '' : `&star=${starId}`}`

export function Constellations({ subjects, stars, level = 3 }: {
  subjects: Subject[]
  stars: SkyStar[]
  /** The level of each column's heading, under the page's own. */
  level?: 2 | 3
}) {
  return (
    <div className="cons">
      {subjects.map(subject => (
        <Constellation key={subject.id} subject={subject} stars={stars.filter(s => s.subjectId === subject.id)} level={level} />
      ))}
    </div>
  )
}

function Constellation({ subject, stars, level }: { subject: Subject; stars: SkyStar[]; level: 2 | 3 }) {
  const Heading = level === 2 ? 'h2' : 'h3'
  const counts = skyCounts(stars)
  const shown = listOrder(stars)
  return (
    <section className="con" style={{ '--c': subject.colour } as CSSProperties}>
      <div className="con-top">
        <Heading className="con-head">
          <Link to={skyOf(subject.id)}>
            <i aria-hidden="true" />
            <span className="con-code">{subject.code}</span>
            {subject.name && <span className="con-name">{subject.name}</span>}
          </Link>
        </Heading>
        {subject.gone && <p className="con-note">Removed in Tidal. Its stars stay in your sky.</p>}
      </div>
      {stars.length > 0 ? (
        <>
          <Health counts={counts} />
          <p className="con-counts">{countsText(counts)}</p>
          <ul className="con-stars">
            {shown.map(s => (
              <li key={s.id}><StarRow star={s} to={skyOf(subject.id, s.id)} aside={stageLabel(s.star.stage)} /></li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="con-counts">No stars here yet</p>
          {!subject.gone && <Link className="con-more" to={`/new?subject=${subject.id}`}>Light the first one</Link>}
        </>
      )}
    </section>
  )
}
