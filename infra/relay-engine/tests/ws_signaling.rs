use base64::{engine::general_purpose::STANDARD, Engine as _};
use birdesk_relay_engine::{relay_server, RendezvousServer};
use hbb_common::{
    bytes::Bytes,
    futures_util::{sink::SinkExt, stream::StreamExt},
    protobuf::Message as _,
    rendezvous_proto::*,
    sodiumoxide::crypto::sign,
    tokio::{
        self,
        net::{TcpListener, UdpSocket},
        time::{sleep, timeout, Duration},
    },
};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

async fn allocate_port_pair() -> (u16, u16) {
    for base in (44100..60000).step_by(20) {
        let rz = base as u16;
        let rl = (base + 10) as u16;
        let udp = UdpSocket::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), rz)).await;
        let t1 = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), rz - 1)).await;
        let t2 = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), rz)).await;
        let t3 = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), rz + 2)).await;
        let r1 = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), rl)).await;
        let r2 = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), rl + 2)).await;
        if let (Ok(u), Ok(a), Ok(b), Ok(c), Ok(d), Ok(e)) = (udp, t1, t2, t3, r1, r2) {
            drop((u, a, b, c, d, e));
            return (rz, rl);
        }
    }
    panic!("no free ephemeral port block available for ws signaling test");
}

async fn wait_ws_ready(url: &str) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        if let Ok(Ok((ws, _))) =
            timeout(Duration::from_secs(2), tokio_tungstenite::connect_async(url)).await
        {
            return ws;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for WebSocket endpoint {url}"
        );
        sleep(Duration::from_millis(50)).await;
    }
}

async fn next_proto_msg(
    ws: &mut tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
) -> RendezvousMessage {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        let frame = timeout(remaining, ws.next())
            .await
            .expect("timed out waiting for protobuf WebSocket message")
            .expect("WebSocket closed unexpectedly")
            .expect("WebSocket read error");
        match frame {
            tungstenite::Message::Binary(bytes) if bytes.is_empty() => {
                // Echo server heartbeat like RendezvousMediator::start_tcp.
                ws.send(tungstenite::Message::Binary(Vec::new()))
                    .await
                    .unwrap();
            }
            tungstenite::Message::Binary(bytes) => {
                return RendezvousMessage::parse_from_bytes(&bytes)
                    .expect("valid RendezvousMessage protobuf");
            }
            tungstenite::Message::Ping(payload) => {
                ws.send(tungstenite::Message::Pong(payload)).await.unwrap();
            }
            tungstenite::Message::Close(_) => {
                panic!("unexpected WebSocket close frame");
            }
            _ => {}
        }
    }
}

#[tokio::test]
async fn end_to_end_wss_register_online_punch_and_relay() {
    sodiumoxide::init().unwrap();
    let dir = std::env::temp_dir().join(format!("birdesk-ws-e2e-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let (rz_port, relay_port) = allocate_port_pair().await;
    let (server_pk, server_sk) = sign::gen_keypair();
    let server_key_b64 = STANDARD.encode(&server_sk.0);
    let server_pub_b64 = STANDARD.encode(&server_pk.0);

    std::env::set_var("BIRDESK_NATIVE_BIND_IP", "127.0.0.1");
    std::env::set_var("BIRDESK_RELAY_ONLY", "1");
    std::env::set_var("TEST_HBBS", "no");
    std::env::set_var("DB_URL", dir.join("peers.sqlite3").to_str().unwrap());
    std::env::set_var("BIRDESK_GRANT_DB", dir.join("grants.sqlite3").to_str().unwrap());
    std::env::set_var("RELAY-SERVERS", format!("127.0.0.1:{relay_port}"));

    let key_for_rz = server_key_b64.clone();
    std::thread::spawn(move || {
        let _ = RendezvousServer::start(rz_port as i32, 0, &key_for_rz, 0);
    });
    let key_for_relay = server_key_b64.clone();
    std::thread::spawn(move || {
        let _ = relay_server::start(&relay_port.to_string(), &key_for_relay);
    });

    let id_ws_url = format!("ws://127.0.0.1:{}", rz_port + 2);
    let relay_ws_url = format!("ws://127.0.0.1:{}", relay_port + 2);

    // 1. Peer B connects persistently over /ws/id and registers via RegisterPk.
    let mut peer_b_ws = wait_ws_ready(&id_ws_url).await;
    let _ = wait_ws_ready(&relay_ws_url).await;

    let (peer_b_sign_pk, _) = sign::gen_keypair();
    let peer_b_id = "22733420".to_owned();
    let mut reg_msg = RendezvousMessage::new();
    reg_msg.set_register_pk(RegisterPk {
        id: peer_b_id.clone(),
        uuid: Bytes::from_static(b"peer-b-uuid"),
        pk: Bytes::copy_from_slice(&peer_b_sign_pk.0),
        ..Default::default()
    });
    peer_b_ws
        .send(tungstenite::Message::Binary(reg_msg.write_to_bytes().unwrap()))
        .await
        .unwrap();

    let reg_resp = next_proto_msg(&mut peer_b_ws).await;
    let Some(rendezvous_message::Union::RegisterPkResponse(rpr)) = reg_resp.union else {
        panic!("expected RegisterPkResponse, got {:?}", reg_resp.union);
    };
    assert_eq!(rpr.result.enum_value(), Ok(register_pk_response::Result::OK));
    assert!(rpr.keep_alive > 0, "expected keep_alive > 0 over WS");

    // 2. Peer A queries OnlineRequest over /ws/id -> Peer B must be online, unknown offline.
    let (mut online_ws, _) = tokio_tungstenite::connect_async(&id_ws_url).await.unwrap();
    let mut online_msg = RendezvousMessage::new();
    online_msg.set_online_request(OnlineRequest {
        id: "64387211".to_owned(),
        peers: vec![peer_b_id.clone(), "999999999".to_owned()],
        ..Default::default()
    });
    online_ws
        .send(tungstenite::Message::Binary(
            online_msg.write_to_bytes().unwrap(),
        ))
        .await
        .unwrap();
    let online_resp = next_proto_msg(&mut online_ws).await;
    let Some(rendezvous_message::Union::OnlineResponse(or_resp)) = online_resp.union else {
        panic!("expected OnlineResponse, got {:?}", online_resp.union);
    };
    assert_eq!(or_resp.states.len(), 1);
    assert_eq!(or_resp.states[0] & 0x80, 0x80, "Peer B should be online");
    assert_eq!(or_resp.states[0] & 0x40, 0x00, "Unknown peer should be offline");

    // 3. Peer A sends PunchHoleRequest over /ws/id.
    let (mut peer_a_signaling_ws, _) = tokio_tungstenite::connect_async(&id_ws_url).await.unwrap();
    let mut ph_req = RendezvousMessage::new();
    ph_req.set_punch_hole_request(PunchHoleRequest {
        id: peer_b_id.clone(),
        licence_key: server_pub_b64.clone(),
        version: "2.0.0-rc.4".to_owned(),
        nat_type: NatType::ASYMMETRIC.into(),
        ..Default::default()
    });
    peer_a_signaling_ws
        .send(tungstenite::Message::Binary(ph_req.write_to_bytes().unwrap()))
        .await
        .unwrap();

    // 4. Peer B receives PunchHole on its already-open persistent WS.
    let incoming_punch = next_proto_msg(&mut peer_b_ws).await;
    let Some(rendezvous_message::Union::PunchHole(ph)) = incoming_punch.union else {
        panic!("expected PunchHole on Peer B WS, got {:?}", incoming_punch.union);
    };
    assert_eq!(ph.nat_type.enum_value(), Ok(NatType::SYMMETRIC));
    assert!(ph.force_relay);
    assert_eq!(ph.relay_server, format!("127.0.0.1:{relay_port}"));

    // 5. Peer B answers with RelayResponse on a fresh /ws/id connection.
    let session_uuid = uuid::Uuid::new_v4().to_string();
    let (mut peer_b_reply_ws, _) = tokio_tungstenite::connect_async(&id_ws_url).await.unwrap();
    let mut rr_msg = RendezvousMessage::new();
    rr_msg.set_relay_response(RelayResponse {
        socket_addr: ph.socket_addr,
        uuid: session_uuid.clone(),
        relay_server: ph.relay_server.clone(),
        version: "2.0.0-rc.4".to_owned(),
        union: Some(relay_response::Union::Id(peer_b_id.clone())),
        ..Default::default()
    });
    peer_b_reply_ws
        .send(tungstenite::Message::Binary(rr_msg.write_to_bytes().unwrap()))
        .await
        .unwrap();

    // 6. Peer A receives RelayResponse on its PunchHoleRequest WS, including signed IdPk.
    let relay_resp_for_a = next_proto_msg(&mut peer_a_signaling_ws).await;
    let Some(rendezvous_message::Union::RelayResponse(rr_a)) = relay_resp_for_a.union else {
        panic!(
            "expected RelayResponse on Peer A WS, got {:?}",
            relay_resp_for_a.union
        );
    };
    assert_eq!(rr_a.uuid, session_uuid);
    assert!(rr_a.refuse_reason.is_empty(), "{}", rr_a.refuse_reason);
    let verified_id_pk =
        IdPk::parse_from_bytes(&sign::verify(rr_a.pk(), &server_pk).unwrap()).unwrap();
    assert_eq!(verified_id_pk.id, peer_b_id);
    assert_eq!(verified_id_pk.pk.as_ref(), &peer_b_sign_pk.0[..]);

    // 7. Both peers pair through /ws/relay and exchange bytes bidirectionally.
    let (mut relay_a, _) = tokio_tungstenite::connect_async(&relay_ws_url).await.unwrap();
    let (mut relay_b, _) = tokio_tungstenite::connect_async(&relay_ws_url).await.unwrap();

    let mut req_relay = RendezvousMessage::new();
    req_relay.set_request_relay(RequestRelay {
        licence_key: server_pub_b64,
        id: peer_b_id,
        uuid: session_uuid,
        ..Default::default()
    });
    let req_bytes = req_relay.write_to_bytes().unwrap();
    relay_a
        .send(tungstenite::Message::Binary(req_bytes.clone()))
        .await
        .unwrap();
    sleep(Duration::from_millis(100)).await;
    relay_b
        .send(tungstenite::Message::Binary(req_bytes))
        .await
        .unwrap();

    relay_a
        .send(tungstenite::Message::Binary(b"hello-from-technician".to_vec()))
        .await
        .unwrap();
    let recv_on_b = timeout(Duration::from_secs(5), relay_b.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(recv_on_b.into_data(), b"hello-from-technician".to_vec());

    relay_b
        .send(tungstenite::Message::Binary(b"hello-from-lite".to_vec()))
        .await
        .unwrap();
    let recv_on_a = timeout(Duration::from_secs(5), relay_a.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(recv_on_a.into_data(), b"hello-from-lite".to_vec());

    drop((peer_b_ws, online_ws, peer_a_signaling_ws, peer_b_reply_ws, relay_a, relay_b));
    let _ = std::fs::remove_dir_all(&dir);
}
