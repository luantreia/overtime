import PlayerRating from '../models/Jugador/PlayerRating.js';
import MatchPlayer from '../models/Partido/MatchPlayer.js';
import MatchTeam from '../models/Partido/MatchTeam.js';

export function kFactor(matchesPlayed, rating) {
  if ((matchesPlayed || 0) < 30) return 32;
  if (rating > 2400) return 16;
  return 24;
}

export function expectedScore(rA, rB) {
  return 1 / (1 + Math.pow(10, (rB - rA) / 400));
}

function normalizeEnum(val) {
  if (!val) return val;
  const s = val.toLowerCase().trim();
  if (s === 'foam') return 'Foam';
  if (s === 'cloth') return 'Cloth';
  if (s === 'masculino') return 'Masculino';
  if (s === 'femenino') return 'Femenino';
  if (s === 'mixto') return 'Mixto';
  if (s === 'libre') return 'Libre';
  return val;
}

export async function getOrCreatePlayerRating({ playerId, competenciaId: rawCompId, temporadaId: rawTempId, modalidad: rawMod, categoria: rawCat }) {
  const modalidad = normalizeEnum(rawMod);
  const categoria = normalizeEnum(rawCat);
  const competenciaId = rawCompId || null;
  const temporadaId = rawTempId || null;
  const query = { playerId, competenciaId, temporadaId, modalidad, categoria };
  let pr = await PlayerRating.findOne(query);
  if (!pr) pr = await PlayerRating.create({ ...query });
  return pr;
}

export async function applyRankedResult({ 
  partidoId, 
  competenciaId: rawCompId, 
  temporadaId: rawTempId, 
  modalidad: rawMod, 
  categoria: rawCat, 
  result, 
  afkPlayerIds = [],
  multiplier = 1
}) {
  const modalidad = normalizeEnum(rawMod);
  const categoria = normalizeEnum(rawCat);

  // Normalize IDs to handle both null and undefined as null
  const competenciaId = rawCompId || null;
  const temporadaId = rawTempId || null;

  // Idempotencia: si este partido ya aplicó rating en este scope (hay filas de MatchPlayer con
  // delta), no se vuelve a aplicar. Antes, un segundo finalize/post-save sumaba otro partido
  // jugado y otro delta a cada jugador. Las filas que crea /ranked/match al armar equipos no
  // tienen delta, así que no cuentan. Para re-aplicar a propósito, revertRankedResult (o
  // recalculate-scope) borra estas filas primero.
  // Límite conocido: dos llamadas simultáneas pueden pasar las dos este chequeo.
  const yaAplicado = await MatchPlayer.exists({
    partidoId, competenciaId, temporadaId, delta: { $ne: null },
  });
  if (yaAplicado) {
    const previos = await MatchPlayer.find({ partidoId, competenciaId, temporadaId }).lean();
    return {
      yaAplicado: true,
      teamAverages: null,
      players: previos.map((m) => ({
        playerId: m.playerId, pre: m.preRating, post: m.postRating, delta: m.delta, teamColor: m.teamColor, isAFK: m.isAFK,
      })),
    };
  }

  const teams = await MatchTeam.find({ partidoId }).lean();
  const rojo = teams.find(t => t.color === 'rojo') || { players: [] };
  const azul = teams.find(t => t.color === 'azul') || { players: [] };

  const currentPlayers = [...rojo.players, ...azul.players].map(id => id.toString());
  
  // Cleanup any "ghost" MatchPlayer records that are not in the final teams for this specific scope
  await MatchPlayer.deleteMany({ 
    partidoId, 
    competenciaId,
    temporadaId,
    playerId: { $nin: currentPlayers } 
  });

  const loadPreRatings = async (playerIds) => {
    return Promise.all((playerIds || []).map(async pid => {
      const pr = await getOrCreatePlayerRating({ playerId: pid, competenciaId, temporadaId, modalidad, categoria });
      return { playerId: pid, rating: pr.rating, matchesPlayed: pr.matchesPlayed, doc: pr };
    }));
  };

  // Load both teams in parallel — no dependency between them
  const [rojoPre, azulPre] = await Promise.all([
    loadPreRatings(rojo.players),
    loadPreRatings(azul.players),
  ]);

  const avg = arr => (arr.length ? arr.reduce((s, x) => s + (x.rating || 1500), 0) / arr.length : 1500);
  const R_rojo_avg = avg(rojoPre);
  const R_azul_avg = avg(azulPre);

  const E_rojo = expectedScore(R_rojo_avg, R_azul_avg);
  const E_azul = 1 - E_rojo;

  const S_rojo = result === 'rojo' ? 1 : result === 'azul' ? 0 : 0.5;
  const S_azul = 1 - S_rojo;

  // Penalty calculation: if someone is AFK, they lose double the losers' team expected delta
  const baseK = 32; // Default for penalty calculation
  const loserExpectedDelta = Math.abs(baseK * (0 - (result === 'rojo' ? (1-E_rojo) : E_rojo)));
  const afkPenalty = Math.max(15, loserExpectedDelta) * 2;

  const updatePlayer = async ({ playerId, preRating, preMatches, teamColor, S_team, E_team, doc }) => {
    const isAFK = afkPlayerIds.includes(playerId.toString());
    const K = kFactor(preMatches, preRating);
    let delta = K * (S_team - E_team);
    const outcome = isAFK ? 'loss' : (S_team === 1 ? 'win' : (S_team === 0 ? 'loss' : 'draw'));

    if (isAFK) {
      delta = -afkPenalty;
    }

    if (multiplier !== 1) {
      delta = delta * multiplier;
    }

    delta = Math.round(delta * 10) / 10;

    const post = preRating + delta;

    // Reuse the pre-loaded document — avoids a redundant findOne per player
    const pr = doc;
    pr.rating = Math.round(post * 10) / 10;
    pr.matchesPlayed = (pr.matchesPlayed || 0) + 1;
    if (outcome === 'win') pr.wins = (pr.wins || 0) + 1;
    if (outcome === 'loss') pr.losses = (pr.losses || 0) + 1;
    if (outcome === 'draw') pr.draws = (pr.draws || 0) + 1;
    pr.lastDelta = delta;
    pr.updatedAt = new Date();
    await pr.save();

    await MatchPlayer.updateOne(
      { partidoId, playerId, temporadaId, competenciaId },
      {
        $set: {
          partidoId, playerId, teamColor, preRating, postRating: pr.rating, delta,
          win: isAFK ? false : S_team === 1,
          outcome,
          isAFK,
          competenciaId, temporadaId, modalidad, categoria
        }
      },
      { upsert: true }
    );

    return { playerId, pre: preRating, post, delta, teamColor, isAFK };
  };

  // Both teams write to independent player documents — safe to run in parallel
  const [rojoSnap, azulSnap] = await Promise.all([
    Promise.all(rojoPre.map(r =>
      updatePlayer({ playerId: r.playerId, preRating: r.rating, preMatches: r.matchesPlayed, teamColor: 'rojo', S_team: S_rojo, E_team: E_rojo, doc: r.doc })
    )),
    Promise.all(azulPre.map(r =>
      updatePlayer({ playerId: r.playerId, preRating: r.rating, preMatches: r.matchesPlayed, teamColor: 'azul', S_team: S_azul, E_team: E_azul, doc: r.doc })
    )),
  ]);

  return {
    teamAverages: { rojo: R_rojo_avg, azul: R_azul_avg },
    players: [...rojoSnap, ...azulSnap]
  };
}

export async function revertRankedResult(partidoId) {
  // Si se pasa como objeto { partidoId }, extraemos el ID
  const id = typeof partidoId === 'object' && partidoId.partidoId ? partidoId.partidoId : partidoId;
  
  const snapshots = await MatchPlayer.find({ partidoId: id });
  
  // Revertir el rating de cada jugador en paralelo
  await Promise.all(snapshots.map(async (snap) => {
    if (typeof snap.delta !== 'number') return;

    const pr = await PlayerRating.findOne({
      playerId: snap.playerId,
      competenciaId: snap.competenciaId || null,
      temporadaId: snap.temporadaId || null,
      modalidad: snap.modalidad,
      categoria: snap.categoria
    });

    if (pr) {
      // Revertir el rating y redondear para evitar ruidos de coma flotante
      pr.rating = Math.round((pr.rating - snap.delta) * 10) / 10;
      pr.matchesPlayed = Math.max(0, (pr.matchesPlayed || 0) - 1);

      const derivedOutcome = snap.outcome || (snap.isAFK ? 'loss' : (snap.win === true ? 'win' : (snap.win === false ? 'loss' : (snap.delta > 0 ? 'win' : (snap.delta < 0 ? 'loss' : 'draw')))));

      if (derivedOutcome === 'win') {
        pr.wins = Math.max(0, (pr.wins || 0) - 1);
      }
      if (derivedOutcome === 'loss') {
        pr.losses = Math.max(0, (pr.losses || 0) - 1);
      }
      if (derivedOutcome === 'draw') {
        pr.draws = Math.max(0, (pr.draws || 0) - 1);
      }
      
      await pr.save();
    }
  }));

  // Limpiar registros de snapshots y equipos
  await MatchPlayer.deleteMany({ partidoId: id });
  await MatchTeam.deleteMany({ partidoId: id });
}
