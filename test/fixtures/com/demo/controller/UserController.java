package com.demo.controller;

import com.demo.common.ApiPaths;
import com.demo.common.Page;
import com.demo.common.Result;
import com.demo.model.Address;
import com.demo.model.CreateUserRequest;
import com.demo.model.Status;
import com.demo.model.User;
import com.demo.model.UserQuery;
import io.swagger.annotations.ApiOperation;
import org.springframework.web.bind.annotation.*;

/**
 * 用户管理
 * @module user
 */
@RestController
@RequestMapping("/api/users")
public class UserController {

    public static final String DETAIL_PATH = "/detail/{id}";

    /**
     * 分页查询用户
     * @param query 查询条件
     * @return 用户分页
     */
    @GetMapping("/page")
    public Result<Page<User>> page(@ModelAttribute UserQuery query) {
        return null;
    }

    /**
     * 查询用户详情
     * @param id 用户ID
     * @return 用户信息
     */
    @GetMapping("/{id}")
    public Result<User> detail(@PathVariable("id") Long id) {
        return null;
    }

    /**
     * 按常量路径查询
     * @param id 用户ID
     */
    @GetMapping(DETAIL_PATH)
    public Result<User> detailByConstant(@PathVariable Long id) {
        return null;
    }

    @GetMapping(ApiPaths.EXPORT)
    public void exportByConstant() {
    }

    /**
     * 创建用户
     * @param request 创建请求
     * @return 新用户
     */
    @PostMapping("/create")
    public Result<User> create(@RequestBody CreateUserRequest request) {
        return null;
    }

    @ApiOperation("删除用户")
    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id, @RequestHeader(value = "X-User-Id", defaultValue = "1") String userId) {
        return null;
    }

    /**
     * 更新用户
     * @param user 用户
     * @return 更新后的用户
     */
    @PostMapping(value = {"/update", "/edit"}, params = "action=save")
    public Result<User> update(@RequestBody User user) {
        return null;
    }

    /**
     * 导出用户
     * @param keyword 关键字
     */
    @GetMapping("/export")
    public void export(@RequestParam(name = "keyword", required = false, defaultValue = "all") String keyword,
                       @CookieValue("session") String session) {
    }
}
