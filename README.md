# NCBI MCP server

Search NCBI records and follow links between Gene, Protein, Nucleotide and OMIM.

Set `NCBI_EMAIL` to supply a contact address for E-utilities. Record the source database with each numeric ID.

## Connect a client

Use Node.js 26 or later. Run these commands in the repository directory.

```sh
npm ci
npm test
```

Replace `/absolute/path/to` with the directory that contains your checkout. Add this entry to your client’s Model Context Protocol (MCP) configuration. The client starts the server over standard input and output.

```json
{
  "mcpServers": {
    "ncbi": {
      "command": "node",
      "args": [
        "/absolute/path/to/ncbi-mcp-server/build/index.js"
      ]
    }
  }
}
```

## Try a request

Select `ncbi_data` in your MCP client. Pass this JSON as the tool arguments.

```json
{
  "method": "search_gene",
  "query": "HBB[gene] AND human[orgn]",
  "limit": 1
}
```

## Use with BioClaw

Set `NCBI_MCP_SERVER_PATH` in BioClaw’s `.env` to the absolute path of this checkout. Run `npm run test:ncbi` from BioClaw to check the [whole suite](https://github.com/DanielTillett/bioclaw/blob/main/docs/servers.md). Prepare the other servers in the suite first.

## Operation reference

The server exposes 1 tool and 7 operations.

### `ncbi_data`

Pass one of these values in `method`. Use `tools/list` to check the input schema. Each row shows the other fields in one example request. A dash means the example used only `method`.

| Method | Example fields |
| --- | --- |
| `search_gene` | `query`, `limit` |
| `get_gene` | `gene_id` |
| `search_protein` | `query`, `limit` |
| `get_protein` | `protein_id` |
| `search_nucleotide` | `query`, `limit` |
| `get_gene_links` | `gene_id`, `link_db` |
| `search_omim` | `query`, `limit` |

## Parameters for `ncbi_data`

Choose a `method` and supply only its parameters. Search methods take a non-blank `query` and an optional integer `limit` from 1 to 100 (default 10). The response contains `query`, a numeric `total`, ranked `results` and any NCBI `warnings`. Previously, non-zero totals could be strings.

Lookups take one string identifier. For example, pass a gene search result’s `uid` as `gene_id`. Missing documents, invalid input and upstream errors set MCP `isError`. A valid search with no matches returns an empty list.

### Methods

#### 1. search_gene

Search NCBI Gene database by keyword.

```json
{
  "method": "search_gene",
  "query": "BRAF",
  "limit": 5
}
```

Returns: gene ID, name, description, organism, chromosome location.

#### 2. get_gene

Get gene details by NCBI Gene ID.

```json
{
  "method": "get_gene",
  "gene_id": "673"
}
```

Returns: full gene summary, aliases, genomic info, RefSeq status.

#### 3. search_protein

Search NCBI Protein database.

```json
{
  "method": "search_protein",
  "query": "human insulin receptor",
  "limit": 5
}
```

Returns: protein accession, title, organism, length.

#### 4. get_protein

Get protein metadata using a single accession, PDB chain identifier (such as `1TUP_A`), legacy protein name or numeric UID. Preserve the case of the chain name.

```json
{
  "method": "get_protein",
  "protein_id": "NP_000199"
}
```

Returns a protein summary including the accession and version.

#### 5. search_nucleotide

Search nucleotide sequences.

```json
{
  "method": "search_nucleotide",
  "query": "BRCA1 mRNA homo sapiens",
  "limit": 5
}
```

Returns: accession, title, organism, sequence length.

#### 6. get_gene_links

Look up linked identifiers for one gene. The default `link_db` is now `omim` because [NCBI retired BioSystems](https://ncbiinsights.ncbi.nlm.nih.gov/2021/08/10/retire-biosystems-database/). Explicit `biosystems` requests return an error. Other targets include `pubmed`, `snp` and `nuccore`.

```json
{
  "method": "get_gene_links",
  "gene_id": "673",
  "link_db": "omim"
}
```

Read linked IDs from `linksets[].linksetdbs[].links`. NCBI may omit `linksetdbs` when no links exist. This does not verify that a gene exists. Use `get_gene` for that check.

#### 7. search_omim

Search OMIM (Online Mendelian Inheritance in Man) for genetic disorders.

```json
{
  "method": "search_omim",
  "query": "cystic fibrosis",
  "limit": 5
}
```

Returns OMIM summary fields such as the UID, title and alternative titles.

## Data source

- **API**: https://eutils.ncbi.nlm.nih.gov/entrez/eutils
- **Search databases**: Gene, Protein, Nucleotide and OMIM
- **Rate limits**: 3 requests/second without API key

## License

MIT
