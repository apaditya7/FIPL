import { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const json = await response.json();
  if (!response.ok) {
    throw new Error(json.error || 'Request failed.');
  }

  return json;
}

function formatDate(isoString) {
  if (!isoString) {
    return 'TBD';
  }

  return new Intl.DateTimeFormat('en-SG', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(isoString));
}

function getTodayTeams(currentMatch) {
  return [currentMatch?.homeTeam, currentMatch?.awayTeam].filter(Boolean);
}

function getTodayMatches(currentMatch) {
  if (!currentMatch) {
    return [];
  }

  return currentMatch.matches?.length ? currentMatch.matches : [currentMatch];
}

function getCaptainSelectionForMatch(team, matchId) {
  return team?.captainSelections?.find((selection) => selection.matchId === matchId) || null;
}

function groupSelectionsByMatch(selections) {
  const grouped = new Map();

  for (const selection of selections || []) {
    const current = grouped.get(selection.matchId) || [];
    current.push(selection);
    grouped.set(selection.matchId, current);
  }

  return grouped;
}

function App() {
  const [state, setState] = useState(null);
  const [selectedTeamId, setSelectedTeamId] = useState(1);
  const [expandedBreakdownUserId, setExpandedBreakdownUserId] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [loading, setLoading] = useState(true);

  const loadLeague = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api('/api/league/state');
      setState(data);
      setStatusMessage('');
    } catch (error) {
      setStatusMessage(error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLeague();
  }, [loadLeague]);

  const leaderboard = useMemo(() => state?.leaderboard || [], [state]);
  const teams = useMemo(() => state?.teams || [], [state]);
  const captainsToday = teams.filter((team) => team.captainSelections?.length);
  const selectedTeam = teams.find((team) => team.id === selectedTeamId) || teams[0] || null;
  const currentMatch = state?.currentMatch || null;
  const todayMatches = getTodayMatches(currentMatch);
  const todayTeams = getTodayTeams(currentMatch);
  const pendingSyncDate = state?.meta?.pendingSyncDate || null;
  const lastProcessedDate = state?.meta?.lastProcessed?.date || null;
  const needsPendingSync = pendingSyncDate && pendingSyncDate !== lastProcessedDate;
  const lastProcessedBreakdowns = state?.meta?.lastProcessedBreakdowns || [];
  const breakdownByUserId = new Map(lastProcessedBreakdowns.map((item) => [item.userId, item]));
  const revealedSelectionsByMatch = groupSelectionsByMatch(currentMatch?.revealedSelections);

  useEffect(() => {
    if (!teams.length) {
      return;
    }

    if (!teams.some((team) => team.id === selectedTeamId)) {
      setSelectedTeamId(teams[0].id);
    }
  }, [selectedTeamId, teams]);

  async function handleCaptainPick(userId, playerId, matchId) {
    setStatusMessage('');
    try {
      await api('/api/league/captain/select', {
        method: 'POST',
        body: JSON.stringify({ userId, playerId, matchId }),
      });
      await loadLeague();
      setStatusMessage('Captain saved.');
    } catch (error) {
      setStatusMessage(error.message);
    }
  }

  async function handleFixtureRefetch() {
    setStatusMessage('');
    try {
      await api('/api/league/fixture/refetch', {
        method: 'POST',
      });
      await loadLeague();
      setStatusMessage('Fixture refreshed.');
    } catch (error) {
      setStatusMessage(error.message);
    }
  }

  async function handleRunScoreSync() {
    setStatusMessage('');
    try {
      const result = await api('/api/league/sync/run', {
        method: 'POST',
      });
      await loadLeague();
      setStatusMessage(result.skipped ? (result.reason || 'Score sync already completed.') : 'Score sync completed.');
    } catch (error) {
      setStatusMessage(error.message);
    }
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,_rgba(255,214,102,0.35),_transparent_36%),linear-gradient(180deg,_#fff6e8_0%,_#fffdf8_55%,_#fff4dd_100%)] text-slate-900">
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-8 px-4 py-6 sm:px-6 lg:px-8">
        <header className="rounded-[2rem] border border-amber-200/70 bg-white/70 p-6 shadow-[0_25px_80px_rgba(144,90,24,0.12)] backdrop-blur">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.35em] text-amber-700">Custom IPL Fantasy League</p>
            <h1 className="mt-3 font-['DM_Serif_Display',Georgia,serif] text-4xl leading-none text-slate-950 sm:text-5xl">
              IPL Fantasy League
            </h1>
          </div>
        </header>

        <section className="grid items-start gap-6 xl:grid-cols-[1.1fr_0.9fr]">
          <div className="grid content-start gap-6 self-start">
            <article className="self-start rounded-[2rem] border border-slate-200 bg-white p-6 shadow-[0_12px_40px_rgba(15,23,42,0.08)]">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.25em] text-slate-500">Leaderboard</p>
                  <h2 className="mt-2 font-['DM_Serif_Display',Georgia,serif] text-3xl text-slate-950">Overall standings</h2>
                </div>
              </div>
              <div className="mt-6 grid gap-3">
                {leaderboard.map((user, index) => (
                  <div key={user.id} className="rounded-2xl border border-slate-200 bg-slate-50">
                    <button
                      className="flex w-full items-center justify-between px-4 py-4 text-left"
                      onClick={() => setExpandedBreakdownUserId((current) => current === user.id ? null : user.id)}
                      type="button"
                    >
                      <div>
                        <p className="text-xs uppercase tracking-[0.25em] text-slate-500">#{index + 1}</p>
                        <p className="mt-1 text-lg font-semibold text-slate-900">{user.team_name}</p>
                        <p className="text-sm text-slate-600">@{user.username}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-3xl font-semibold text-slate-950">{user.total_points}</p>
                        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">points</p>
                      </div>
                    </button>
                    {expandedBreakdownUserId === user.id ? (
                      <div className="border-t border-slate-200 bg-white px-4 py-4">
                        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                          Previous day breakdown{lastProcessedDate ? `: ${lastProcessedDate}` : ''}
                        </p>
                        {breakdownByUserId.get(user.id)?.players?.length ? (
                          <div className="mt-3 grid gap-2">
                            {breakdownByUserId.get(user.id).players.map((player) => (
                              <div key={player.playerId} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3">
                                <div>
                                  <p className="font-medium text-slate-900">{player.playerName}</p>
                                  <p className="text-xs text-slate-500">Base {player.basePoints} | x{player.multiplier}</p>
                                </div>
                                <p className="text-sm font-semibold text-slate-900">{player.totalPoints} pts</p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-3 text-sm text-slate-600">No previous-day score breakdown available yet.</p>
                        )}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              {lastProcessedDate ? (
                <p className="mt-4 text-xs uppercase tracking-[0.2em] text-slate-500">
                  Click a team to view the {lastProcessedDate} player breakdown.
                </p>
              ) : null}
              {needsPendingSync ? (
                <div className="mt-5 flex items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4">
                  <p className="text-sm text-amber-950">
                    Scores for {pendingSyncDate} have not been processed yet.
                  </p>
                  <button
                    className="rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                    onClick={handleRunScoreSync}
                    type="button"
                  >
                    Run score sync
                  </button>
                </div>
              ) : null}
            </article>

            <article className="self-start rounded-[2rem] border border-slate-200 bg-slate-950 p-6 text-white shadow-[0_12px_40px_rgba(15,23,42,0.12)]">
              <p className="text-sm font-semibold uppercase tracking-[0.25em] text-amber-300">Today&apos;s Fixture</p>
              {currentMatch ? (
                <>
                  <h2 className="mt-2 font-['DM_Serif_Display',Georgia,serif] text-3xl">
                    {currentMatch.matches?.length > 1 ? 'Today\'s fixtures' : `${currentMatch.homeTeam} vs ${currentMatch.awayTeam}`}
                  </h2>
                  <p className="mt-3 text-sm text-slate-300">
                    Match date: {currentMatch.date}
                  </p>
                  {currentMatch.matches?.length > 1 ? (
                    <div className="mt-5 grid gap-3">
                      {currentMatch.matches.map((match) => (
                        <div key={match.matchId} className="rounded-2xl border border-white/10 bg-white/5 px-4 py-4">
                          <p className="text-lg font-semibold">{match.homeTeam} vs {match.awayTeam}</p>
                          <p className="mt-1 text-xs uppercase tracking-[0.2em] text-slate-300">
                            Locks {formatDate(match.lockAtUtc)}
                          </p>
                          {!match.hiddenUntilLock ? (
                            <div className="mt-3 grid gap-2">
                              {(revealedSelectionsByMatch.get(match.matchId) || []).map((pick) => (
                                <div key={pick.userId} className="flex items-center justify-between rounded-2xl border border-white/10 bg-black/10 px-3 py-3">
                                  <div>
                                    <p className="text-xs uppercase tracking-[0.2em] text-amber-200">{pick.teamName}</p>
                                    <p className="mt-1 font-semibold">{pick.playerName}</p>
                                  </div>
                                  <div className="text-right text-sm text-slate-300">
                                    <p>@{pick.username}</p>
                                    <p>{pick.isAutoAssigned ? 'Auto-assigned' : 'Manual pick'} | x{pick.multiplier}</p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {currentMatch.matches?.length > 1 ? null : (
                    <div className="mt-5 grid gap-3">
                      {!currentMatch.hiddenUntilLock ? (
                        currentMatch.revealedSelections.map((pick) => (
                          <div key={pick.userId} className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-4 py-4">
                            <div>
                              <p className="text-xs uppercase tracking-[0.2em] text-amber-200">{pick.teamName}</p>
                              <p className="mt-1 text-lg font-semibold">{pick.playerName}</p>
                            </div>
                            <div className="text-right text-sm text-slate-300">
                              <p>@{pick.username}</p>
                              <p>{pick.isAutoAssigned ? 'Auto-assigned' : 'Manual pick'} | x{pick.multiplier}</p>
                            </div>
                          </div>
                        ))
                      ) : null}
                    </div>
                  )}
                </>
              ) : (
                <div className="mt-3 space-y-4 text-sm text-slate-300">
                  <p>No IPL fixture is available for today yet.</p>
                  <button
                    className="rounded-full bg-white px-4 py-2 font-medium text-slate-950 hover:bg-slate-100"
                    onClick={handleFixtureRefetch}
                    type="button"
                  >
                    Refetch fixture
                  </button>
                </div>
              )}
            </article>
          </div>

          <div className="grid content-start gap-6 self-start">
            <article className="self-start rounded-[2rem] border border-slate-200 bg-white p-6 shadow-[0_12px_40px_rgba(15,23,42,0.08)]">
              <p className="text-sm font-semibold uppercase tracking-[0.25em] text-slate-500">Captain Board</p>
              <div className="mt-5 flex flex-wrap gap-3">
                {teams.map((team) => (
                  <button
                    key={team.id}
                    className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                      selectedTeam?.id === team.id
                        ? 'bg-slate-950 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                    onClick={() => setSelectedTeamId(team.id)}
                    type="button"
                  >
                    {team.team_name}
                  </button>
                ))}
              </div>
              {selectedTeam ? (
                <div className="mt-5 rounded-3xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-[0.2em] text-slate-500">@{selectedTeam.username}</p>
                      <h3 className="mt-1 text-xl font-semibold text-slate-950">{selectedTeam.team_name}</h3>
                      <p className="text-sm text-slate-600">
                        {todayMatches.length > 1 ? 'Pick one captain for each fixture.' : `Today's pick: ${selectedTeam.captainSelections?.[0] ? `${selectedTeam.captainSelections[0].playerName} (x${selectedTeam.captainSelections[0].multiplier})` : 'Not selected yet'}`}
                      </p>
                    </div>
                    <div className="rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-700">
                      Eligible today: {selectedTeam.roster.filter((player) => todayTeams.includes(player.ipl_team)).length}
                    </div>
                  </div>
                  <div className="mt-4 grid gap-4">
                    {todayMatches.map((match) => {
                      const selection = getCaptainSelectionForMatch(selectedTeam, match.matchId);
                      const eligibleCount = selectedTeam.roster.filter((player) => [match.homeTeam, match.awayTeam].includes(player.ipl_team)).length;

                      return (
                        <section key={match.matchId} className="rounded-3xl border border-slate-200 bg-white p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Fixture</p>
                              <h4 className="mt-1 text-lg font-semibold text-slate-950">{match.homeTeam} vs {match.awayTeam}</h4>
                              <p className="text-sm text-slate-600">
                                Pick: {selection ? `${selection.playerName} (x${selection.multiplier})` : 'Not selected yet'}
                              </p>
                              <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                                Locks {formatDate(match.lockAtUtc)}
                              </p>
                            </div>
                            <div className="rounded-full bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700">
                              Eligible: {eligibleCount}
                            </div>
                          </div>
                          <div className="mt-4 grid gap-3">
                            {selectedTeam.roster.map((player) => {
                              const isEligibleForMatch = [match.homeTeam, match.awayTeam].includes(player.ipl_team);
                              const isActive = selection?.playerId === player.player_id;

                              return (
                                <div key={`${match.matchId}-${player.player_id}`} className={`rounded-2xl border px-4 py-4 ${isActive ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-white'}`}>
                                  <div className="flex items-center justify-between gap-4">
                                    <div>
                                      <p className="text-lg font-semibold text-slate-950">{player.player_name}</p>
                                      <p className="text-sm text-slate-600">{player.ipl_team || 'Team not set in config'}</p>
                                    </div>
                                    <span className={`rounded-full px-3 py-1 text-xs font-medium ${isEligibleForMatch ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                                      {isEligibleForMatch ? 'Playing this match' : 'Not in this fixture'}
                                    </span>
                                  </div>
                                  <div className="mt-4 flex flex-wrap gap-3">
                                    <button
                                      className={`rounded-full px-4 py-2 text-sm font-medium ${
                                        isEligibleForMatch && match.hiddenUntilLock
                                          ? 'bg-slate-950 text-white hover:bg-slate-800'
                                          : 'cursor-not-allowed bg-slate-200 text-slate-500'
                                      }`}
                                      disabled={!isEligibleForMatch || !match.hiddenUntilLock}
                                      onClick={() => handleCaptainPick(selectedTeam.id, player.player_id, match.matchId)}
                                      type="button"
                                    >
                                      {match.hiddenUntilLock ? 'Set captain' : 'Locked'}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <div className="mt-5 rounded-3xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-500">Captains today</p>
                <div className="mt-4 grid gap-3">
                  {captainsToday.length ? (
                    todayMatches.map((match) => (
                      <div key={match.matchId} className="rounded-2xl border border-slate-200 bg-white px-4 py-4">
                        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">{match.homeTeam} vs {match.awayTeam}</p>
                        <div className="mt-3 grid gap-3">
                          {captainsToday.map((team) => {
                            const selection = getCaptainSelectionForMatch(team, match.matchId);
                            if (!selection) {
                              return null;
                            }

                            return (
                              <div key={`${match.matchId}-${team.id}`} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4">
                                <div>
                                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">{team.team_name}</p>
                                  <p className="mt-1 text-lg font-semibold text-slate-950">{selection.playerName}</p>
                                </div>
                                <p className="text-sm text-slate-600">@{team.username}</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-slate-600">No captains selected yet for today.</p>
                  )}
                </div>
              </div>
            </article>

          </div>
        </section>

        <footer className="rounded-[2rem] border border-amber-200/60 bg-white/70 p-5 text-sm text-slate-600 backdrop-blur">
          Shared league board backed by <code>config/users.json</code> and <code>config/rules.json</code>.
          {statusMessage ? <span className="ml-3 text-rose-600">{statusMessage}</span> : null}
          {loading ? <span className="ml-3 text-amber-700">Refreshing...</span> : null}
        </footer>
      </div>
    </main>
  );
}

export default App;
