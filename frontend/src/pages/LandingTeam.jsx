import React from 'react';

const TEAM = [
  {
    name: 'drg. Intan Farizka',
    credentials: 'Sp.Rad.O.M. Subsp.Rad.P(K)',
    role: 'Ka.Bag',
    photo: '/films/ourteam/drg.intan.png',
  },
  {
    name: 'drg. M. Novo Perwira Lubis',
    credentials: 'Sp.RKG., Subsp.Rad.D(K)',
    role: null,
    photo: '/films/ourteam/drg.novo.png',
  },
  {
    name: 'drg. Sariyani Pancasari Audry Arifin',
    credentials: 'Sp.RKG',
    role: null,
    photo: '/films/ourteam/drg.audrey.png',
  },
];

export default function LandingTeam() {
  return (
    <section id="tim" className="lp-team" aria-labelledby="lp-team-heading">
      <div className="lp-team-wrap">
        <header className="lp-team-head">
          <p className="lp-team-kicker">
            <span aria-hidden="true" />
            Tim dokter pendiri
          </p>
          <h2 id="lp-team-heading">
            Para ahli yang membimbing sejak langkah pertama.
          </h2>
          <p className="lp-team-lead">
            Radiologi kedokteran gigi yang presisi lahir dari bimbingan klinis
            yang konsisten sejak awal pengembangan Serene&nbsp;X&#8209;Core.
          </p>
        </header>

        <ul className="lp-team-grid">
          {TEAM.map((member) => (
            <li key={member.name} className="lp-team-card">
              <img
                src={member.photo}
                alt={`${member.name}, ${member.credentials}`}
                width="600"
                height="800"
                loading="lazy"
              />
              <div className="lp-team-scrim" aria-hidden="true" />
              <div className="lp-team-info">
                {member.role && (
                  <span className="lp-team-role">{member.role}</span>
                )}
                <strong>{member.name}</strong>
                <span>{member.credentials}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
