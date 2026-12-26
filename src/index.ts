#!/usr/bin/env node
import { calls, callSignal } from './call-scope.js';

import { setTimeout as delayForSlot } from 'node:timers/promises';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import axios from 'axios';

const searches = {
  search_gene: 'gene',
  search_protein: 'protein',
  search_nucleotide: 'nucleotide',
  search_omim: 'omim',
} as const;

const searchFields = ['query', 'limit'];
const methodFields = {
  search_gene: searchFields,
  get_gene: ['gene_id'],
  search_protein: searchFields,
  get_protein: ['protein_id'],
  search_nucleotide: searchFields,
  get_gene_links: ['gene_id', 'link_db'],
  search_omim: searchFields,
};
type Method = keyof typeof methodFields;

const inputSchema = {
  type: 'object' as const,
  properties: {
    method: { type: 'string', enum: Object.keys(methodFields) },
    query: {
      type: 'string',
      pattern: '\\S',
      description: 'Entrez term for a search method.',
    },
    gene_id: {
      type: 'string',
      pattern: '^[1-9][0-9]*$',
      description: 'NCBI Gene UID for get_gene or get_gene_links.',
    },
    protein_id: {
      type: 'string',
      pattern:
        '^(?:[1-9][0-9]*|(?:[A-Za-z]|[0-9]+[A-Za-z_])[A-Za-z0-9_]*(?:\\.[0-9]+)?)$',
      description: 'One protein UID or accession, optionally versioned.',
    },
    link_db: {
      type: 'string',
      pattern: '^[a-zA-Z][a-zA-Z0-9_]*$',
      description:
        'Target Entrez database for get_gene_links, such as omim (default) or pubmed.',
    },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: 100,
      description: 'Maximum number of summaries per search. Defaults to 10.',
    },
  },
  required: ['method'],
  additionalProperties: false,
};
const validate = new AjvJsonSchemaValidator().getValidator(inputSchema);

const contact = process.env.NCBI_EMAIL?.trim();
const api = axios.create({
  baseURL: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
  timeout: 30000,
  headers: {
    Accept: 'application/json',
    'User-Agent': 'NCBI-MCP-Server/1.0.0',
  },
  params: {
    tool: 'ncbi-mcp-server',
    retmode: 'json',
    ...(contact ? { email: contact } : {}),
  },
});

// Queue every request start, including summaries, across concurrent tool calls.
let slot = Promise.resolve();
let lastStart = -Infinity;
async function pace() {
  const signal = callSignal();
  const ready = slot.then(async () => {
    signal?.throwIfAborted();
    let remaining;
    while ((remaining = lastStart + 350 - performance.now()) > 0)
      await delayForSlot(Math.ceil(remaining), undefined, { signal });
    signal?.throwIfAborted();
    lastStart = performance.now();
  });
  slot = ready.catch(() => {});
  await ready;
}
api.interceptors.request.use(async (config) => {
  await pace();
  config.signal = callSignal(config.signal as AbortSignal | undefined);
  return config;
});

type RecordData = Record<string, unknown>;

function record(value: unknown, source: string): RecordData {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`Invalid ${source} response`);
  const data = value as RecordData;
  if (data.error || data.ERROR)
    throw new Error(`NCBI reported an error in ${source}`);
  return data;
}

function ids(value: unknown, source: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some((id) => typeof id !== 'string' || !/^[1-9][0-9]*$/.test(id))
  )
    throw new Error(`Invalid ${source} identifiers`);
  return value;
}

async function request(
  endpoint: string,
  params: Record<string, string | number>,
) {
  const { data } = await api.get<unknown>(endpoint, { params });
  return record(data, endpoint);
}

async function summaries(db: string, identifiers: string[]) {
  const response = await request('/esummary.fcgi', {
    db,
    id: identifiers.join(','),
  });
  const result = record(response.result, 'ESummary');
  const uids = ids(result.uids, 'ESummary');
  if (!uids.length) throw new Error('No matching summary found');
  const byId = new Map(
    uids.map((uid) => {
      const row = record(result[uid], 'ESummary record');
      if (row.uid !== uid) throw new Error('Mismatched summary identifier');
      return [uid, row] as const;
    }),
  );
  if (uids.length !== identifiers.length || byId.size !== uids.length)
    throw new Error('Incomplete summary response');
  return identifiers.map((id) => {
    if (db === 'protein' && !/^[0-9]+$/.test(id)) {
      const row = byId.get(uids[0])!;
      // PDB chain names can be case-sensitive. Accept an exact match first.
      const names = [row.caption, row.accessionversion];
      const canonical = /^[0-9][A-Za-z0-9]{3}_/.test(id)
        ? id.slice(0, 4).toUpperCase() + id.slice(4)
        : id.toUpperCase();
      if (!names.includes(id) && !names.includes(canonical))
        throw new Error('Mismatched protein accession');
      return row;
    }
    const row = byId.get(id);
    if (!row) throw new Error('Missing requested summary');
    return row;
  });
}

async function search(db: string, query: string, limit: number) {
  const response = await request('/esearch.fcgi', {
    db,
    term: query,
    retmax: limit,
  });
  const result = record(response.esearchresult, 'ESearch');
  const list = ids(result.idlist, 'ESearch');
  const total =
    typeof result.count === 'string' && /^[0-9]+$/.test(result.count)
      ? Number(result.count)
      : result.count;
  if (
    typeof total !== 'number' ||
    !Number.isSafeInteger(total) ||
    total < 0 ||
    list.length !== Math.min(limit, total) ||
    new Set(list).size !== list.length
  )
    throw new Error('Invalid or incomplete ESearch results');
  if (result.errorlist) {
    const errors = record(result.errorlist, 'ESearch diagnostics');
    // An OR search may have both matches and unmatched phrases.
    for (const [key, values] of Object.entries(errors)) {
      if (key === 'phrasesnotfound' && Array.isArray(values)) continue;
      if (!Array.isArray(values) || values.length)
        throw new Error('NCBI could not apply the complete search term');
    }
  }
  const results = list.length ? await summaries(db, list) : [];
  return {
    query,
    total,
    results,
    ...(Array.isArray((result.errorlist as Record<string, unknown>)?.phrasesnotfound) &&
      { unmatched_phrases: (result.errorlist as Record<string, unknown>).phrasesnotfound }),
    ...(result.warninglist ? { warnings: result.warninglist } : {}),
  };
}

async function links(geneId: string, target: string) {
  const db = target === 'nucleotide' ? 'nuccore' : target;
  if (db === 'biosystems')
    throw new Error(
      'NCBI retired BioSystems. Choose an active link_db such as omim or pubmed.',
    );
  const data = await request('/elink.fcgi', { dbfrom: 'gene', db, id: geneId });
  if (!Array.isArray(data.linksets) || data.linksets.length !== 1)
    throw new Error('Invalid ELink response');
  const set = record(data.linksets[0], 'ELink record');
  const sources = ids(set.ids, 'ELink');
  if (set.dbfrom !== 'gene' || sources.length !== 1 || sources[0] !== geneId)
    throw new Error('Mismatched ELink source');
  // A valid record without links omits linksetdbs.
  if (set.linksetdbs !== undefined) {
    if (!Array.isArray(set.linksetdbs)) throw new Error('Invalid ELink groups');
    for (const entry of set.linksetdbs) {
      const group = record(entry, 'ELink group');
      if (group.dbto !== db) throw new Error('Mismatched ELink target');
      ids(group.links, 'ELink');
    }
  }
  return data;
}

async function invoke(args: RecordData) {
  const checked = validate(args);
  if (!checked.valid) throw new Error(checked.errorMessage);
  const method = args.method as Method;
  const fields = methodFields[method];
  for (const key of Object.keys(args)) {
    if (key !== 'method' && !fields.includes(key))
      throw new Error(`Unexpected parameter ${key} for ${method}`);
  }
  const value = args[fields[0]];
  if (typeof value !== 'string')
    throw new Error(`${fields[0]} is required for ${method}`);
  switch (method) {
    case 'get_gene':
      return (await summaries('gene', [value]))[0];
    case 'get_protein':
      return (await summaries('protein', [value]))[0];
    case 'get_gene_links':
      return links(
        value,
        typeof args.link_db === 'string' ? args.link_db.toLowerCase() : 'omim',
      );
    default:
      return search(
        searches[method],
        value.trim(),
        typeof args.limit === 'number' ? args.limit : 10,
      );
  }
}

const server = new Server(
  { name: 'ncbi-server', version: '1.0.0' },
  { capabilities: { tools: {} } },
);
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'ncbi_data',
      description:
        'Search Gene, Protein, Nucleotide or OMIM summaries with query and optional limit. Look up one gene_id or protein_id, or use get_gene_links with gene_id and optional link_db.',
      inputSchema,
    },
  ],
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => calls.run(extra.signal, async () => {
  try {
    if (params.name !== 'ncbi_data') throw new Error('Unknown NCBI tool');
    const data = await invoke(params.arguments ?? {});
    return { content: [{ type: 'text', text: JSON.stringify(data) }] };
  } catch (error) {
    let message =
      error instanceof Error ? error.message : 'NCBI request failed';
    if (axios.isAxiosError(error))
      message = error.response
        ? `NCBI API returned HTTP ${error.response.status}`
        : 'NCBI connection failed or timed out';
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
    };
  }
}));

await server.connect(new StdioServerTransport());
