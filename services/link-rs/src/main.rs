//! `chernobyl-link host DIR PORT`: hosts the PC's onion address, prints `ADDRESS ...`.
//! `chernobyl-link guest DIR ADDRESS`: opens a local port that leads there, prints `PORT ...`.
use anyhow::{bail, Result};
use std::path::Path;

#[tokio::main]
async fn main() -> Result<()> {
    let a: Vec<String> = std::env::args().collect();
    match a.get(1..).unwrap_or_default() {
        [mode, dir, port] if mode == "host" => {
            let port = port.parse()?;
            let tor = chblink::join(Path::new(dir)).await?;
            chblink::host(&tor, port, |address| println!("ADDRESS {address}")).await
        }
        [mode, dir, address] if mode == "guest" => {
            println!(
                "PORT {}",
                chblink::Guest::new(Path::new(dir)).open(address).await?
            );
            std::future::pending().await
        }
        _ => bail!("usage: chernobyl-link host DIR PORT | guest DIR ADDRESS"),
    }
}
