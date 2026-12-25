# NCBI MCP Server

Model Context Protocol (MCP) server for NCBI E-utilities — access Gene, Protein, Nucleotide, and OMIM databases from the National Center for Biotechnology Information.

## Features

- **Single unified tool** (`ncbi_data`) with 7 methods
- No API key required — uses the public NCBI E-utilities
- Gene search and lookup (symbols, descriptions, genomic locations)
- Protein sequence search and metadata
- Nucleotide sequence search
- Cross-database gene links to OMIM and PubMed
- OMIM genetic disorder search

## Installation

```bash
git clone https://github.com/DanielTillett/ncbi-mcp-server.git
cd ncbi-mcp-server
nvm use  # Node.js 26
npm ci
npm test  # builds the server and runs offline stdio tests
```

## Usage

Set `NCBI_EMAIL` in the server environment to supply a contact address with requests. If unset or blank, the server omits the address. Each server process spaces all E-utilities requests at least 350 ms apart. If several processes share an IP address, coordinate their traffic to stay within [NCBI’s request limits](https://www.ncbi.nlm.nih.gov/books/NBK25499/).

Configure an MCP client to launch the compiled server.

```json
{
  "mcpServers": {
    "ncbi": {
      "command": "node",
      "args": ["/path/to/ncbi-mcp-server/build/index.js"]
    }
  }
}
```

## Tool: ncbi_data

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

## Data Source

- **API**: https://eutils.ncbi.nlm.nih.gov/entrez/eutils
- **Search databases**: Gene, Protein, Nucleotide and OMIM
- **Rate limits**: 3 requests/second without API key

## License

MIT
