// Standalone guest transport. All gameplay mutations are authenticated callables.
// The sole direct write is this member's boolean presence, as permitted by RTDB rules.
export function isPartyV2(code, version) {
  if (String(version) === '1') return false;
  return String(version) === '2' || /^[A-Z0-9]{7}$/.test(String(code));
}

export function createPartyV2Transport({ call, watch, write, disconnect, uid, onConnectionError = () => {}, onConnectionChange = () => {} }) {
  let membership = null;
  let generation = 0;
  let connectionUnsub = null;
  let pendingDisconnect = null;
  let disconnectHandle = null;

  const path = (suffix) => {
    if (!membership) throw new Error('Party v2 membership required');
    return 'partyV2/' + membership.code + '/' + suffix;
  };
  const requireMember = () => {
    if (!membership) throw new Error('Party v2 membership required');
    if (uid() !== membership.uid) throw new Error('Party v2 authentication changed');
    return membership;
  };

  async function join(code) {
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{7}$/.test(code)) throw new Error('Invalid v2 room code');
    const before = uid();
    if (!before) throw new Error('Anonymous authentication required');
    const attempt = ++generation;
    const result = await call({ action: 'join', code });
    if (!result || result.code !== code || typeof result.playerId !== 'string' ||
      !/^[A-Za-z0-9_-]+$/.test(result.playerId) || typeof result.sessionId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(result.sessionId) || !['client', 'host'].includes(result.role)) {
      throw new Error('Invalid v2 membership response');
    }
    if (attempt !== generation || uid() !== before) {
      // Only remove the obsolete join if the same authenticated identity is still active.
      if (uid() === before && !membership) await call({action:'leave',code,sessionId:result.sessionId}).catch(() => {});
      throw new Error('Party v2 join interrupted');
    }
    membership = {...result, uid: before};
    return result;
  }

  function watchPresence() {
    const member = requireMember();
    const online = path('public/players/' + member.playerId + '/connections/' + member.sessionId);
    const ownGeneration = generation;
    connectionUnsub?.();
    connectionUnsub = watch('.info/connected', (connected) => {
      if (generation !== ownGeneration) return;
      if (connected !== true) { onConnectionChange(false); return; }
      if (pendingDisconnect) return;
      pendingDisconnect = (async () => {
        const handle = disconnect(online);
        await handle.set(false);
        if (generation !== ownGeneration || uid() !== member.uid) {
          await handle.cancel().catch(() => {});
          return;
        }
        disconnectHandle = handle;
        await write(online,true);
        if (generation === ownGeneration && uid() === member.uid) onConnectionChange(true);
      })().catch(onConnectionError).finally(() => { pendingDisconnect = null; });
    }, onConnectionError);
  }

  function watchRoom(next,error) { requireMember(); return watch(path('public/meta'),next,error); }
  function watchPlayers(next,error) { requireMember(); return watch(path('public/players'),next,error); }
  function watchOwnRound(roundId, onBallot, onReaction, error) {
    const member = requireMember();
    if (!/^[A-Za-z0-9_-]+$/.test(roundId)) throw new Error('Invalid v2 round');
    const ballot = watch(path('ballots/' + roundId + '/' + member.uid), onBallot,error);
    const reaction = watch(path('reactions/' + roundId + '/' + member.uid), onReaction,error);
    return () => { ballot(); reaction(); };
  }
  async function vote(roundId,choice) {
    const member = requireMember();
    if (!['yes','no'].includes(choice) || !/^[A-Za-z0-9_-]+$/.test(roundId)) throw new Error('Invalid vote');
    return call({action:'vote',code:member.code,sessionId:member.sessionId,roundId,choice});
  }
  async function react(roundId,reaction) {
    const member = requireMember();
    if (!['wow','heart','laugh','fire'].includes(reaction) || !/^[A-Za-z0-9_-]+$/.test(roundId)) throw new Error('Invalid reaction');
    return call({action:'react',code:member.code,sessionId:member.sessionId,roundId,reaction});
  }
  async function leave() {
    ++generation;
    connectionUnsub?.();
    connectionUnsub = null;
    const member = membership;
    membership = null;
    // Do not disable disconnect protection until leave has completed.
    if (pendingDisconnect) await pendingDisconnect.catch(() => {});
    if (member && uid() === member.uid) {
      try {
        await call({action:'leave',code:member.code,sessionId:member.sessionId});
        if(disconnectHandle) await disconnectHandle.cancel();
      } catch {
        // If callable failed/offline, leave the onDisconnect registration in place.
      }
    }
    disconnectHandle = null;
  }
  return {join,watchPresence,watchRoom,watchPlayers,watchOwnRound,vote,react,leave};
}