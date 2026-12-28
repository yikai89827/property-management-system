import { TenantContext } from './tenant-context';
import { TenantService } from './tenant.service';
import { BusinessException } from '../exceptions/business.exception';

describe('项目数据范围', () => {
  const tenant = new TenantService();

  it('未授权项目不可访问', () => {
    TenantContext.run(
      {
        companyId: 1,
        userId: 4,
        projectScopes: [5],
        allProjectsScope: false,
      },
      () => {
        expect(tenant.canAccessProject(5)).toBe(true);
        expect(tenant.canAccessProject(6)).toBe(false);
        expect(() => tenant.assertProjectAccess(6)).toThrow(BusinessException);
        expect(tenant.allowedProjectIds()).toEqual([5]);
      },
    );
  });

  it('全部项目范围不过滤', () => {
    TenantContext.run(
      {
        companyId: 1,
        userId: 1,
        projectScopes: [],
        allProjectsScope: true,
      },
      () => {
        expect(tenant.canAccessProject(6)).toBe(true);
        expect(tenant.allowedProjectIds()).toBeNull();
      },
    );
  });
});
