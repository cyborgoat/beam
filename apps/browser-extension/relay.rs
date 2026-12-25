//! Chrome/Edge launch this small stdin/stdout host, never another Beam instance.
//! The transport forwards only length-prefixed JSON frames after both ends
//! authenticate using fresh values in Beam's per-user session file.
use std::{
    fs,
    io::{self, Read, Write},
    net::{Ipv4Addr, TcpStream},
    time::Duration,
};

fn read_frame(input: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut len = [0; 4];
    input.read_exact(&mut len)?;
    let n = u32::from_le_bytes(len) as usize;
    if n == 0 || n > 512 * 1024 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut buf = vec![0; n];
    input.read_exact(&mut buf)?;
    Ok(buf)
}
fn write_frame(output: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    output.write_all(&(bytes.len() as u32).to_le_bytes())?;
    output.write_all(bytes)?;
    output.flush()
}
fn forward(mut input: impl Read, mut output: impl Write) -> io::Result<()> {
    loop {
        write_frame(&mut output, &read_frame(&mut input)?)?;
    }
}

fn main() -> io::Result<()> {
    if std::env::args().nth(1).as_deref()
        != Some("chrome-extension://nmnebplgicceoeaccamniohofindkjmd/")
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let session = fs::read_to_string(std::env::current_exe()?.with_file_name("session"))?;
    let fields: Vec<_> = session.lines().collect();
    let [port, auth, proof] = fields.as_slice() else {
        return Err(io::ErrorKind::InvalidData.into());
    };
    let port = port
        .parse::<u16>()
        .map_err(|_| io::ErrorKind::InvalidData)?;
    let mut stream =
        TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_secs(2))?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    write_frame(&mut stream, format!(r#"{{"auth":"{auth}"}}"#).as_bytes())?;
    if read_frame(&mut stream)? != format!(r#"{{"proof":"{proof}"}}"#).as_bytes() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    stream.set_read_timeout(None)?;
    let writer = stream.try_clone()?;
    std::thread::spawn(move || {
        let _ = forward(io::stdin().lock(), writer);
        std::process::exit(0);
    });
    forward(stream, io::stdout().lock())
}
