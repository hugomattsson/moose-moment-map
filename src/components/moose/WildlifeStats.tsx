const wildlifeStats = [
  { value: '72,320', label: 'Wildlife collisions in Sweden in 2025', detail: 'Almost 200 per day', source: 'National Wildlife Accident Council (NVR)' },
  { value: '5,582', label: 'Moose collisions in 2025', detail: '', source: 'NVR' },
  { value: '~5', label: 'People killed per year in car–moose collisions', detail: '', source: 'Folksam' },
  { value: '~10 billion', label: 'SEK per year in societal cost of wildlife collisions', detail: '', source: 'Swedish Transport Administration (Trafikverket)' },
  { value: '2×', label: 'Moose collisions in September–October', detail: 'In several counties', source: 'NVR' },
];

export function WildlifeStats({ compact = false }: { compact?: boolean }) {
  return <dl className={`wildlife-stats${compact ? ' wildlife-stats-compact' : ''}`} aria-label="Swedish wildlife collision statistics">
    {wildlifeStats.map(stat => <div className="wildlife-stat" key={stat.value}>
      <dt>{stat.label}</dt>
      <dd className="wildlife-stat-value">{stat.value}</dd>
      {stat.detail && <dd className="wildlife-stat-detail">{stat.detail}</dd>}
      <dd className="wildlife-stat-source">Source: {stat.source}</dd>
    </div>)}
  </dl>;
}

export function WildlifeSources() {
  return <footer className="wildlife-sources"><h2>Sources</h2><ul>
    <li><a href="https://www.viltolycka.se/" target="_blank" rel="noopener noreferrer">National Wildlife Accident Council (NVR) · viltolycka.se <span aria-hidden="true">↗</span></a></li>
    <li><a href="https://www.trafikverket.se/" target="_blank" rel="noopener noreferrer">Swedish Transport Administration · trafikverket.se <span aria-hidden="true">↗</span></a></li>
  </ul></footer>;
}
