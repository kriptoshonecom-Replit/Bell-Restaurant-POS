// Manage store → Customization: the look of the store this Bell runs.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getGetBrandQueryKey, useGetBrand, useSaveBrand } from '@workspace/api-client-react';
import { BrandEditor } from '@/brand';
import { errorText } from '@/session';

export function CustomizationPanel() {
  const queryClient = useQueryClient();
  const brand = useGetBrand({ query: { queryKey: getGetBrandQueryKey() } });
  const save = useSaveBrand();
  const [message, setMessage] = useState('');
  if (!brand.data) return <div className="dialog-copy">{brand.isError ? errorText(brand.error) : 'Loading…'}</div>;
  return <>
    {message && <div className="status-message" role="status" data-testid="brand-message">{message}</div>}
    <BrandEditor initial={brand.data} busy={save.isPending} onSave={(data) => save.mutate({ data }, {
      onSuccess: (result) => { setMessage(result.message); void queryClient.invalidateQueries({ queryKey: getGetBrandQueryKey() }); },
      onError: (error) => setMessage(errorText(error)),
    })} />
  </>;
}
