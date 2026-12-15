import { notFound } from "next/navigation";
import { GuestRoom } from "@/components/guest-room";
import { getRoomByCode, joinUrlFor, readChatRecord } from "@/src/server/rooms";

export const dynamic = "force-dynamic";

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
	const { code } = await params;
	const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
	const room = normalized.length === 6 ? getRoomByCode(normalized) : null;
	if (!room) {
		notFound();
		return null;
	}
	const record = readChatRecord(room.chatId);
	return (
		<GuestRoom
			code={room.code}
			title={record?.title ?? "Session"}
			joinUrl={joinUrlFor(room.code)}
		/>
	);
}
