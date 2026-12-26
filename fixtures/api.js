import axios from 'axios';

// Replace the network at the adapter so request defaults and pacing still run.
axios.defaults.adapter = async (config) => {
  const { db, dbfrom, id, term, retmax, email, tool, retmode } = config.params;
  if (
    retmode !== 'json' ||
    tool !== 'ncbi-mcp-server' ||
    email !== (process.env.NCBI_EMAIL?.trim() || undefined)
  )
    throw new Error('Unexpected E-utilities parameters');
  const ok = (data) => ({
    status: 200,
    data,
    config,
    headers: {},
    statusText: 'OK',
  });
  if (config.url === '/esearch.fcgi') {
    const search = (page) => ok({ esearchresult: page });
    switch (term) {
      case 'mixed':
      case 'rejected':
        return search({
          count: '1',
          idlist: ['11'],
          errorlist: term === 'mixed'
            ? { phrasesnotfound: ['unknown'] }
            : { fieldsnotfound: ['fake'] },
        });
      case 'empty':
        return search({
          count: '0',
          idlist: [],
          errorlist: { phrasesnotfound: [term], fieldsnotfound: [] },
          warninglist: { outputmessages: ['No items found.'] },
        });
      case 'broken':
        return ok('<html>Unavailable</html>');
      case 'error':
        return ok({ ERROR: 'Invalid request' });
      case 'invalid':
        return search({
          count: '0',
          idlist: [],
          errorlist: { fieldsnotfound: ['fake'] },
        });
      case 'count':
        return search({ count: '2a', idlist: ['11', '22'] });
      case 'short':
        return search({ count: '3', idlist: ['11'] });
      case 'duplicate':
        return search({ count: '2', idlist: ['11', '11'] });
      case 'missing':
        return search({ count: '2', idlist: ['11', '33'] });
      case 'http':
        throw new axios.AxiosError(
          'private contact and query',
          'ERR_BAD_REQUEST',
          config,
          undefined,
          { status: 429 },
        );
      default:
        return search({
          count: '3',
          idlist: ['11', '22', '44'].slice(0, retmax),
        });
    }
  }
  if (config.url === '/esummary.fcgi') {
    if (id === '99')
      return ok({
        result: {
          uids: ['99'],
          99: { uid: '99', error: 'cannot get document summary' },
        },
      });
    if (id === '98') return ok({ result: { uids: ['11'], 11: { uid: '11' } } });
    if (id === '97') return ok({ result: { uids: [] } });
    const accession = new Map([
      ['1TUP_A', ['1310960', '1TUP_A']],
      ['1tup_A', ['1310960', '1TUP_A']],
      ['4HHB_B', ['231023', '4HHB_B']],
      ['TVHUM', ['68897', 'TVHUM']],
      ['2XYZ_a', ['51', '2XYZ_a']],
      ['2XYZ_A', ['51', '2XYZ_a']],
    ]).get(id);
    if (accession) {
      const [uid, caption] = accession;
      return ok({
        result: {
          uids: [uid],
          [uid]: { uid, caption, accessionversion: caption },
        },
      });
    }
    const uids = (
      id.startsWith('NP_') ? ['119395736'] : id.split(',')
    ).reverse();
    const result = { uids };
    for (const uid of uids) {
      if (uid === '33') continue;
      result[uid] = { uid, db, started: performance.now() };
      if (uid === '119395736')
        Object.assign(result[uid], {
          caption: 'NP_000199',
          accessionversion: 'NP_000199.2',
        });
    }
    return ok({ result });
  }
  if (config.url === '/elink.fcgi') {
    if (db === 'bad')
      return ok({ linksets: [], ERROR: 'Invalid db name specified' });
    const set = { dbfrom, ids: [id] };
    if (id === '97') set.error = 'Unknown record';
    if (id !== '98')
      set.linksetdbs = [{ dbto: id === '99' ? 'wrong' : db, links: ['123'] }];
    return ok({ linksets: [set] });
  }
  throw new Error('Unexpected request');
};
