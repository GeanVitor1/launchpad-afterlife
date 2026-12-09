# Pre-registered methodology (v2, Portuguese)

Registered on 8 Dec 2026 at 13:25 UTC, before any census result was read (private research commit `813715b`). Only the pre-registration is published here; dated results stay out of this repository until CoinGecko confirms that publishing aggregates derived from API data is allowed.

Substitui as definições do rascunho acima onde houver conflito. O rascunho fica como histórico.

### Universo, moldura e amostra
- **Unidade:** token (mint) — nunca o pool.
- **Moldura populacional (pump.fun):** todas as transações **bem-sucedidas** (`err = null`) assinadas pela mint authority do pump.fun
  `TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM` dentro da janela, com log `Instruction: Create*`. Fonte: **RPC Solana**
  (`getSignaturesForAddress`, `getTransaction`) — independente do índice da CoinGecko. `N_pop` = contagem dessa lista.
- **Moldura (outros launchpads):** até achar uma conta exclusiva de criação on-chain, a moldura é o **índice da CoinGecko**
  (megafilter por `dexes` + `pool_created_hour_*`), rotulada na tela como "entre os pools que a CoinGecko indexa".
- **Coorte C(L, d):** tokens criados em [t_obs − (d+1)·24 h, t_obs − d·24 h), d ∈ {1, 7, 30}.
- **Amostra:** aleatória simples, sem reposição, da moldura (semente registrada no JSON). Alvo n = 385 por coorte (±5 p.p. a 95%);
  mínimo publicável n = 100 (±10 p.p.). Tudo o que for sorteado entra no denominador — inclusive o que a CoinGecko não acha.
- **Exclusões (só estas):** transação com erro; transação sem log de criação; mint duplicado.

### Variáveis medidas no instante t_obs (por token, somando TODOS os pools do token)
- Pools: `GET /onchain/networks/solana/tokens/{mint}/pools` (todas as páginas) — segue a migração automaticamente.
- **Liquidez real `Lr`:** pools AMM → `reserve_in_usd` (CoinGecko). Bonding curve ainda não concluída → reservas **reais** de quote
  lidas on-chain (conta da curva) × preço USD do quote (CoinGecko). Motivo: `reserve_in_usd` de bonding curve inclui reserva
  **virtual** (hipótese a confirmar na v2 com dado bruto; se confirmada, vira achado publicado).
- **Atividade `T24`:** Σ (buys + sells) em `transactions.h24` dos pools do token.
- **Graduado `G`:** pump.fun → flag `complete` da conta da bonding curve on-chain (byte 48); outros → `launchpad_details.completed`
  (CoinGecko). Graduação é **atributo**, não categoria de sobrevivência.

### Categorias (mutuamente exclusivas e exaustivas; limiares fixados AGORA)
| Categoria | Definição |
|---|---|
| **Não indexado (NI)** | CoinGecko responde 404 ou lista 0 pools para o mint → liquidez não verificável pela CoinGecko. Fica no denominador e é publicado. |
| **Sem liquidez (SL)** | indexado e `Lr < L_min` |
| **Zumbi (Z)** | `Lr ≥ L_min` e `T24 < T_min` |
| **Vivo (V)** | `Lr ≥ L_min` e `T24 ≥ T_min` |
Primário: **L_min = US$1.000; T_min = 10 negociações/24 h**. Sensibilidade publicada junto: L_min ∈ {100; 10.000}, T_min ∈ {1; 50}.

### Métricas e estatística
- Para cada categoria k: `p_k = n_k / n` (denominador = todos os sorteados válidos), IC 95% de **Wilson**. Estimativa populacional
  `p_k · N_pop` (só pump.fun, onde N_pop é medido).
- Graduação: `g = n_G / n` (IC Wilson) e distribuição de categorias **condicionada** a G e a não-G.
- Comparação entre launchpads/coortes: diferença de proporções com IC 95% (Newcombe); "diferença" só é afirmada se o IC não cruza 0.
- **Cobertura do índice:** `1 − p_NI` — quanto da população on-chain a CoinGecko enxerga.

### O que NÃO afirmamos
- "Sobreviveu 30 dias" — só afirmamos o **estado em t_obs** de tokens com idade d (corte transversal). A única série longitudinal
  é a atividade diária (OHLCV diário com `include_empty_intervals=true`): dias com volume > 0 desde o lançamento.
- Nenhuma taxa sem n, janela, t_obs, limiares e link para o JSON bruto.

