// Everything one uploader has put on archive.org, from the "Uploaded by" link on a video.
import { useParams, useSearchParams } from 'react-router-dom';
import { getUploader, getUploaderKey } from '../api/uploader';
import { useAsync } from '../hooks';
import { Avatar } from '../components/UploaderLink';
import { quote, VIDEOS_BASE } from './VideosPage';
import { ChannelPage } from './CreatorPage';

export default function UploaderPage() {
  const { handle = '' } = useParams();
  const [params] = useSearchParams();
  const from = params.get('v') ?? '';
  const { data } = useAsync(async () => {
    const [who, key] = await Promise.all([getUploader(from), getUploaderKey(from)]);
    return { who, key };
  }, [from]);
  const name = data?.who?.name ?? `@${handle}`;
  return (
    <ChannelPage
      key={from}
      title={name}
      query={data?.key ? `${VIDEOS_BASE} AND uploader:${quote(data.key)}` : undefined}
      avatar={<Avatar src={data?.who?.avatar} size={72} />}
    />
  );
}
