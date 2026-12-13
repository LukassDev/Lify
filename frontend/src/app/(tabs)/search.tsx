import { Redirect, useLocalSearchParams } from 'expo-router';

export default function SearchTab() {
  const { genre } = useLocalSearchParams<{ genre?: string }>();
  return <Redirect href={{ pathname: '/', params: { search: '1', ...(genre ? { genre } : {}) } }} />;
}
