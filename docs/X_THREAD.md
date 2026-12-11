# Last Bid X thread draft

**1/5**

Wallet cleaners burn Solana tokens they call dead. Before you burn one, check its last bid. We built Last Bid for Long Tail with @coingecko_api and @superteam.

**2/5**

The open-source cleaners we read decide "dead" from price, value or reserves. Under $500 of reserves. Under $1,000 of liquidity. Under $0.10 of value. Neither asks Jupiter whether the exact balance can still be sold before burning it.

**3/5**

We asked. We took every sellable and sub-cent public balance from our December 10 probe and requested a Jupiter order with the holder as taker. Then we simulated it on mainnet. 222 of 225 unchanged balances executed. 26 quoted under $0.10 still beat the fees, by small amounts. A burn leaves no sale record at all.

**4/5**

Last Bid shows the live bid, the fees, the deposit you get back and the difference from burning. If you sell, you sign the swap, then a close that writes the evidence hash on chain as a memo. The server never signs.

**5/5**

CoinGecko pool, trade and wallet-history data show where the market and your cost basis stand. The census, evidence feed and Rust attestation crate are open. Data by CoinGecko API. Not tax advice.
