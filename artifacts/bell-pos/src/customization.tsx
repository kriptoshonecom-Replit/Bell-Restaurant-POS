// Manage store → Customization: the look of the store this Bell runs.
import { useQueryClient } from '@tanstack/react-query';
import { getGetBrandQueryKey, getGetOwnBrandQueryKey, useGetOwnBrand, useSaveBrand } from '@workspace/api-client-react';
import { BrandEditor } from '@/brand';
import { errorText } from '@/session';

export function CustomizationPanel({ onNotice }: { onNotice: (text: string, tone?: 'success' | 'error') => void }) {
  const queryClient = useQueryClient();
  const brand = useGetOwnBrand({ query: { queryKey: getGetOwnBrandQueryKey(), gcTime: 0, refetchOnWindowFocus: false } });
  const save = useSaveBrand();
  if (!brand.data) return <div className="dialog-copy">{brand.isError ? errorText(brand.error) : 'Loading…'}</div>;
  return <>
    <BrandEditor initial={brand.data.own} inherited={brand.data.inherited} locked={brand.data.locked} busy={save.isPending} onSave={(data) => save.mutate({ data }, {
      onSuccess: (result) => { onNotice(result.message); void queryClient.invalidateQueries({ queryKey: getGetBrandQueryKey() }); },
      onError: (error) => onNotice(errorText(error), 'error'),
    })} />
  </>;
}
