import { createPortal } from 'react-dom';
import { useTralo } from '../store/TraloContext';
import { DAY_MS, formatDateLong, formatTime } from '../lib/dates';
import { currentStreakMs, streakStartMs } from '../lib/recovery';

/**
 * Hidden on screen and shown only by the `@media print` stylesheet.
 * Rendered straight into <body> so the app root can be hidden while printing.
 */
export function PrintArchive() {
  const { entries, trackers, goals, habits } = useTralo();
  if (typeof document === 'undefined') return null;

  const now = Date.now();
  const generated = new Date(now);
  const totalWords = entries.reduce((sum, entry) => sum + entry.wordCount, 0);

  const content = (
    <div id="print-archive" aria-hidden="true">
      <article className="print-doc">
        <header>
          <h1>Tralo Journal Archive</h1>
          <p className="print-meta">
            Generated {formatDateLong(generated)} at {formatTime(generated)} · {entries.length}{' '}
            {entries.length === 1 ? 'entry' : 'entries'} · {totalWords.toLocaleString()} words · Plain-text print
            copy
          </p>
        </header>

        {trackers.length > 0 ? (
          <>
            <h3>Recovery</h3>
            <table>
              <thead>
                <tr>
                  <th>Tracker</th>
                  <th>Category</th>
                  <th>Clean since</th>
                  <th>Current streak</th>
                  <th>Slips logged</th>
                </tr>
              </thead>
              <tbody>
                {trackers.map((tracker) => {
                  const elapsed = currentStreakMs(tracker, now);
                  const days = Math.floor(elapsed / DAY_MS);
                  const hours = Math.floor((elapsed % DAY_MS) / 3_600_000);
                  return (
                    <tr key={tracker.id}>
                      <td>{tracker.name}</td>
                      <td>{tracker.category}</td>
                      <td>{formatDateLong(new Date(streakStartMs(tracker)))}</td>
                      <td>
                        {days}d {hours}h
                      </td>
                      <td>{tracker.slips.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        ) : null}

        {goals.length > 0 ? (
          <>
            <h3>Goals</h3>
            <table>
              <thead>
                <tr>
                  <th>Goal</th>
                  <th>Target date</th>
                  <th>Priority</th>
                  <th>Progress</th>
                </tr>
              </thead>
              <tbody>
                {goals.map((goal) => (
                  <tr key={goal.id}>
                    <td>{goal.title}</td>
                    <td>{goal.targetDate}</td>
                    <td>{goal.priority}</td>
                    <td>{goal.progress}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}

        {habits.length > 0 ? (
          <>
            <h3>Daily habits</h3>
            <table>
              <thead>
                <tr>
                  <th>Habit</th>
                  <th>Days completed</th>
                </tr>
              </thead>
              <tbody>
                {habits.map((habit) => (
                  <tr key={habit.id}>
                    <td>{habit.title}</td>
                    <td>{habit.completions.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}

        <h3>Journal entries</h3>
        {entries.length === 0 ? (
          <p>No entries yet.</p>
        ) : (
          entries.map((entry) => {
            const created = new Date(entry.createdAt);
            return (
              <section key={entry.id} className="print-entry">
                <h2>{entry.title || 'Untitled entry'}</h2>
                <p className="print-meta">
                  {formatDateLong(created)} at {formatTime(created)} · {entry.notebook}
                  {entry.mood ? ` · ${entry.mood}` : ''} · {entry.wordCount} words
                  {entry.tags.length > 0 ? ` · ${entry.tags.map((tag) => `#${tag}`).join(' ')}` : ''}
                </p>
                {entry.body.trim() ? <div className="print-body">{entry.body}</div> : null}
                {entry.transcript.trim() ? (
                  <div className="print-transcript">
                    <strong>Voice transcript</strong>
                    {'\n'}
                    {entry.transcript}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
      </article>
    </div>
  );

  return createPortal(content, document.body);
}
